import { ModalBridge, messageOrigin } from '@cs/limit/modal/bridge'
import { currentDelayReason } from '@cs/limit/common'
import type { LimitReason } from '@cs/limit/types'

describe('modal message boundary', () => {
    for (const scheme of ['chrome-extension', 'moz-extension', 'safari-web-extension']) {
        test(`${scheme}: same WindowProxy from another origin cannot stop or delay`, async () => {
            const iframe = document.createElement('iframe')
            document.body.appendChild(iframe)
            const peer = iframe.contentWindow!
            const origin = `${scheme}://trusted-id`
            const sent = rstest.spyOn(peer, 'postMessage').mockImplementation(() => {})
            const stop = rstest.fn(), delay = rstest.fn()
            new ModalBridge(`${origin}/static/limit.html`, () => peer).register('stop', stop).register('delay', delay)
            for (const untrusted of ['https://evil.test', 'null', '', `${origin}.evil.test`]) {
                for (const code of ['stop', 'delay']) window.dispatchEvent(new MessageEvent('message', {
                    source: peer, origin: untrusted, data: { kind: 'request', code, requestId: 'attack', data: {} },
                }))
            }
            expect(stop).not.toHaveBeenCalled()
            expect(delay).not.toHaveBeenCalled()
            expect(sent).not.toHaveBeenCalled()
            for (const code of ['stop', 'delay']) window.dispatchEvent(new MessageEvent('message', {
                source: peer, origin, data: { kind: 'request', code, requestId: 'valid', data: {} },
            }))
            await Promise.resolve()
            expect(stop).toHaveBeenCalledTimes(1)
            expect(delay).toHaveBeenCalledTimes(1)
            expect(sent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'response' }), origin)
            iframe.remove()
        })
    }

    test('wrong window and malformed requests are rejected', () => {
        const handler = rstest.fn()
        new ModalBridge('https://parent.test/path', () => window).register('stop', handler)
        for (const event of [
            { source: null, data: { kind: 'request', code: 'stop', requestId: 'x' } },
            { source: window, data: { kind: 'request', code: 'stop' } },
            { source: window, data: null },
        ]) window.dispatchEvent(new MessageEvent<unknown>('message', { origin: 'https://parent.test', ...event }))
        expect(handler).not.toHaveBeenCalled()
        for (const origin of ['*', 'null', 'data:text/html,test', 'file:///tmp/test']) {
            expect(() => messageOrigin(origin)).toThrow()
        }
    })

    test('legitimate request-response still completes; forged response is ignored', async () => {
        const iframe = document.createElement('iframe')
        document.body.appendChild(iframe)
        const peer = iframe.contentWindow!, origin = 'chrome-extension://response-test'
        rstest.spyOn(peer, 'postMessage').mockImplementation((payload: any) => {
            for (const senderOrigin of ['https://evil.test', origin]) window.dispatchEvent(new MessageEvent('message', {
                source: peer, origin: senderOrigin, data: { ...payload, kind: 'response', data: senderOrigin },
            }))
        })
        const bridge = new ModalBridge(origin, () => peer)
        expect(await bridge.request('stop', undefined)).toBe(origin)
        iframe.remove()
    })

    test('display side keeps receiving page data on opaque origins without permitting action handlers', () => {
        const display = rstest.fn()
        const bridge = new ModalBridge('*', () => window, true).register('url', display)
        expect(() => bridge.register('stop', rstest.fn())).toThrow()
        expect(() => bridge.register('delay', rstest.fn())).toThrow()
        window.dispatchEvent(new MessageEvent('message', {
            source: window, origin: 'null', data: { kind: 'request', code: 'url', requestId: 'file-page', data: 'file:///example.html' },
        }))
        expect(display).toHaveBeenCalledWith('file:///example.html')
        expect(() => new ModalBridge('*', () => window)).toThrow()
    })
})

describe('delay authorization', () => {
    for (const type of ['VISIT', 'PERIOD', 'DAILY', 'WEEKLY'] as const) {
        test(`${type}: only the current eligible rule can be delayed`, () => {
            const current: LimitReason = { type, id: 1, cond: [], allowDelay: true, delayCount: 2 }
            expect(currentDelayReason({ ...current }, current)).toBe(current)
            for (const request of [null, [], {}, { ...current, id: 2 }, { ...current, type: 'FOCUS' },
                { ...current, delayCount: 1 }, { ...current, allowDelay: false }]) {
                expect(currentDelayReason(request, current)).toBeUndefined()
            }
            expect(currentDelayReason(current, { ...current, allowDelay: false })).toBeUndefined()
            expect(currentDelayReason(current, undefined)).toBeUndefined()
        })
    }
})
