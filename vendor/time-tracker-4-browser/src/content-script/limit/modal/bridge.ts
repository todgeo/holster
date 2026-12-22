import type { LimitReason, Reason } from '../types'

type Handler<Input extends unknown = void, Output extends unknown = void> = {
    req: Input
    res: Output
}

type MakeRegistry<C extends string, I extends unknown = void, O extends unknown = void> = Record<C, Handler<I, O>>

type BridgeRegistry =
    & MakeRegistry<'reason', Reason | undefined>
    & MakeRegistry<'visitTime', number>
    & MakeRegistry<'delay', LimitReason>
    & MakeRegistry<'url', string>
    & MakeRegistry<'stop'>

type BridgeCode = keyof BridgeRegistry
type BridgeRequest<C extends BridgeCode> = BridgeRegistry[C]['req']
type BridgeResponse<C extends BridgeCode> = BridgeRegistry[C]['res']
type BridgeHandler<T extends BridgeCode> = (req: BridgeRequest<T>) => Awaitable<BridgeResponse<T>>

type RpcBase<C extends BridgeCode> = {
    code: C
    requestId: string
}

type RpcRequest<C extends BridgeCode> = RpcBase<C> & {
    kind: 'request'
    data: BridgeRequest<C>
}

type RpcResponse<C extends BridgeCode> = RpcBase<C> & {
    kind: 'response'
    data: BridgeResponse<C>
}

const isRpcRequest = (payload: unknown): payload is RpcRequest<BridgeCode> => {
    return isRpcPayload(payload) && payload.kind === 'request'
}

const isRpcResponse = (payload: unknown): payload is RpcResponse<BridgeCode> => {
    return isRpcPayload(payload) && payload.kind === 'response'
}

function isRpcPayload(payload: unknown): payload is RpcRequest<BridgeCode> | RpcResponse<BridgeCode> {
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false
    const message = payload as Record<string, unknown>
    return typeof message.requestId === 'string' && message.requestId.length <= 128 &&
        typeof message.code === 'string' && ['reason', 'visitTime', 'delay', 'url', 'stop'].includes(message.code)
}

// URL.origin may be "null" for extension schemes in some implementations.
// A literal opaque origin must never authenticate a privileged message.
export function messageOrigin(url: string): string {
    const parsed = new URL(url)
    if (parsed.origin !== 'null') return parsed.origin
    if (['chrome-extension:', 'moz-extension:', 'safari-web-extension:'].includes(parsed.protocol) && parsed.host) {
        return `${parsed.protocol}//${parsed.host}`
    }
    throw new Error('Unsupported modal message origin')
}

export class ModalBridge {
    private readonly pendingCache = new Map<string, ArgCallback<RpcResponse<BridgeCode>>>()
    private readonly handlers = new Map<BridgeCode, BridgeHandler<BridgeCode>>()
    private readonly onMessageBound: (ev: MessageEvent) => void
    private readonly expectedOrigin: string | undefined

    constructor(private origin: string, private peer: () => Window | undefined, untrustedParent = false) {
        // The display side receives page data, including opaque file-page origins.
        // Only that side may opt out; the manager accepting actions always pins
        // the extension origin. A page message never authorizes an action there.
        this.expectedOrigin = untrustedParent ? undefined : messageOrigin(origin)
        this.origin = this.expectedOrigin ?? '*'
        this.onMessageBound = this.onMessage.bind(this)
        window.addEventListener('message', this.onMessageBound)
    }

    register<C extends BridgeCode>(code: C, handler: BridgeHandler<C>): ModalBridge {
        if (this.expectedOrigin === undefined && (code === 'stop' || code === 'delay')) {
            throw new Error('Action handlers require a trusted extension origin')
        }
        this.handlers.set(code, handler as unknown as BridgeHandler<BridgeCode>)
        return this
    }

    request<C extends BridgeCode>(code: C, req: BridgeRequest<C>): Promise<BridgeResponse<C>> {
        const requestId = `${code}-${Date.now()}-${Math.random().toString(12).slice(2)}`
        if (!this.peer()) return Promise.reject("Peer window is not available")
        return new Promise<BridgeResponse<C>>((resolve, reject) => {
            const t = window.setTimeout(() => {
                this.pendingCache.delete(requestId)
                reject("Timeout")
            }, 1_000)
            this.pendingCache.set(requestId, msg => {
                if (msg.kind !== 'response' || msg.code !== code) return
                clearTimeout(t)
                this.pendingCache.delete(requestId)
                resolve(msg.data)
            })
            this.send({ kind: 'request', code, requestId, data: req })
        })
    }

    private send<C extends BridgeCode>(payload: RpcRequest<C> | RpcResponse<C>): void {
        try {
            this.peer()?.postMessage(payload, this.origin)
        } catch {
            // ignored
        }
    }

    private async onMessage(ev: MessageEvent) {
        if (!ev.source || this.peer() !== ev.source ||
            (this.expectedOrigin !== undefined && ev.origin !== this.expectedOrigin)) return
        const { data: payload } = ev
        if (isRpcRequest(payload)) {
            const { code, data: reqData, requestId } = payload
            const handler = this.handlers.get(code)
            if (!handler) return
            const data = await handler(reqData)
            this.send({ kind: 'response', requestId, code, data })
        } else if (isRpcResponse(payload)) {
            const pending = this.pendingCache.get(payload.requestId)
            pending?.(payload)
        }
    }
}
