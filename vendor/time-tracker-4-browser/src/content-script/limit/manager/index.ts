import { getExtensionOrigin, getUrl } from '@api/chrome/runtime'
import { trySendMsg2Runtime } from '@api/sw/common'
import locationWatcher from '@cs/location-watcher'
import { ModalBridge } from '../modal/bridge'
import { currentDelayReason } from '../common'
import type { Reason, VisitData } from '../types'
import DelayCoordinator from './delay-coordinator'
import ScreenLocker from './screen-locker'
import LimitState from './state'

const MODAL_URL = getUrl('static/limit.html')
const TAG_NAME = 'extension-time-tracker-overlay'
const CHROME_HIDE_CLS = '__web-inspector-hide-shortcut__'

type ShowArgs = [reason: Reason]

function createRootElement(): HTMLElement {
    const element = document.createElement(TAG_NAME)
    element.style.display = 'block'
    element.style.position = 'fixed'
    element.style.inset = '0'
    element.style.width = '100vw'
    element.style.height = '100vh'
    element.style.zIndex = String(Number.MAX_SAFE_INTEGER)
    return element
}

function isValidFrame(iframe: HTMLIFrameElement): boolean {
    try {
        const url = new URL(iframe.src)
        const expected = new URL(MODAL_URL)
        return url.protocol === expected.protocol && url.host === expected.host && url.pathname === expected.pathname
    } catch {
        return false
    }
}

class ModalManager {
    #el?: HTMLElement
    #iframe?: HTMLIFrameElement
    #sl = new ScreenLocker()
    // Holster: with web_accessible_resources.use_dynamic_url (Chrome edition)
    // MODAL_URL carries a per-session ID, but the framed page runs at the
    // extension's real origin, which is what its messages come from.
    #bridge = new ModalBridge(getExtensionOrigin(), () => this.#iframe?.contentWindow ?? undefined)
    #reqQueue: Parameters<ModalBridge['request']>[] = []
    #content?: ShowArgs
    #observer?: MutationObserver
    #fallback?: HTMLElement

    init(state: LimitState, delayCoord: DelayCoordinator, visit: VisitData) {
        locationWatcher.onCurrChange(() => this.#notify('url', locationWatcher.url))
        this.#bridge
            .register('delay', request => {
                const reason = currentDelayReason(request, state.reasons[0])
                if (reason) delayCoord.process(reason)
            })
            // fixme: refactor this, this action should be handled by the focus processor
            .register('stop', () => {
                if (state.reasons[0]?.type === 'FOCUS') return trySendMsg2Runtime('focus.action', 'stop')
            })

        this.#notify('url', locationWatcher.url)
        this.#startObserve()

        visit.onChange(time => this.#notify('visitTime', time))
        state.onChange(current => current ? this.#show(current) : this.#hide())
    }

    #notify(...params: Parameters<ModalBridge['request']>) {
        if (!this.#iframe?.contentWindow || !isValidFrame(this.#iframe)) {
            this.#reqQueue.push(params)
            return
        }
        this.#bridge.request(...params).then(() => {
            if (params[0] === 'reason' && this.#content?.[0] === params[1] && this.#fallback) {
                this.#fallback.style.display = 'none'
            }
        }).catch(() => { })
    }

    #startObserve() {
        if (this.#observer) return
        this.#observer = new MutationObserver(mutations => {
            const el = this.#el
            const iframe = this.#iframe
            if (!el || !this.#content) return
            const removed = mutations.flatMap(m => Array.from(m.removedNodes))
                .some(n => n === el || (n instanceof Element && n.contains(el) || (iframe && n === iframe)))
            if (removed) {
                this.#show(...this.#content)
                return
            }

            if (el.classList.contains(CHROME_HIDE_CLS)) {
                el.classList.remove(CHROME_HIDE_CLS)
            }
            if (el.style.display === 'none') {
                el.style.display = 'block'
            }
            if (iframe?.classList.contains(CHROME_HIDE_CLS)) {
                iframe.classList.remove(CHROME_HIDE_CLS)
            }
            if (iframe?.style.display === 'none' || iframe?.style.visibility === 'hidden') {
                this.#show(...this.#content)
            }
        })
    }

    #observeTargets() {
        if (!this.#observer || !this.#el) return
        this.#observer.disconnect()
        this.#observer.observe(document.body, { childList: true })
        this.#el.shadowRoot && this.#observer.observe(this.#el.shadowRoot, { childList: true })
        this.#observer.observe(this.#el, { attributes: true, attributeFilter: ['style', 'class'] })
        this.#iframe && this.#observer.observe(this.#iframe, { attributes: true, attributeFilter: ['style', 'class'] })
    }

    async #initFrame(): Promise<void> {
        const root = await this.#prepareRoot()
        if (!root) return
        const existing = root.querySelector('iframe')
        if (existing instanceof HTMLIFrameElement) {
            if (isValidFrame(existing)) {
                this.#iframe = existing
                this.#batchRequest()
                return
            }
            existing.remove()
        }
        const iframe = document.createElement('iframe')
        iframe.src = `${MODAL_URL}?url=${encodeURIComponent(locationWatcher.url)}`
        iframe.style.width = '100vw'
        iframe.style.height = '100vh'
        iframe.style.border = 'none'
        root.append(iframe)

        return new Promise(resolve => {
            let finished = false
            const finish = () => {
                if (finished) return
                finished = true
                clearTimeout(timeout)
                resolve()
            }
            const timeout = window.setTimeout(finish, 2000)
            iframe.onload = () => {
                if (this.#iframe && this.#iframe !== iframe) {
                    return finish()
                }
                if (!isValidFrame(iframe) && this.#content) {
                    void this.#show(...this.#content)
                    return finish()
                }

                this.#iframe = iframe
                this.#batchRequest()
                finish()
            }
            iframe.onerror = finish
        })
    }

    #batchRequest() {
        const pending = this.#reqQueue
        this.#reqQueue = []
        for (const params of pending) this.#notify(...params)
    }

    async #prepareRoot(): Promise<ShadowRoot | null> {
        const inner = (): ShadowRoot | null => {
            const exist = this.#el ?? document.querySelector(TAG_NAME)
            if (exist instanceof HTMLElement) {
                this.#el = exist
                this.#fallback = exist.shadowRoot?.querySelector('[data-limit-fallback]') as HTMLElement | undefined
                if (!document.body.contains(exist)) {
                    document.body.appendChild(exist)
                }
                return exist.shadowRoot
            }
            this.#el = createRootElement()
            document.body.appendChild(this.#el)
            const root = this.#el.attachShadow({ mode: 'open' })
            const fallback = document.createElement('div')
            fallback.dataset.limitFallback = ''
            fallback.setAttribute('role', 'alert')
            fallback.style.cssText = 'position:absolute;inset:0;z-index:1;display:grid;place-content:center;text-align:center;padding:24px;box-sizing:border-box;background:#171a22;color:#fff;font:18px system-ui,sans-serif;line-height:1.5'
            const title = document.createElement('strong')
            title.textContent = 'Website blocked by Holster'
            title.style.fontSize = '28px'
            const detail = document.createElement('span')
            detail.textContent = 'Open Time & Focus from the Holster toolbar button to review the rule.'
            fallback.append(title, detail)
            root.append(fallback)
            this.#fallback = fallback
            return root
        }
        if (document.body) return inner()

        return new Promise(resolve => {
            window.addEventListener('load', () => resolve(inner()))
        })
    }

    async #show(reason: Reason) {
        this.#content = [reason]
        if (this.#fallback) this.#fallback.style.display = 'grid'
        const elInvalid = !this.#el || !document.body.contains(this.#el)
        const iframeInvalid = !this.#iframe || !this.#iframe.isConnected || !isValidFrame(this.#iframe)
        if (elInvalid || iframeInvalid) {
            this.#el = undefined
            this.#iframe = undefined
            await this.#initFrame()
        }
        if (this.#content?.[0] !== reason) return
        this.#observeTargets()

        if (!this.#el) {
            await this.#initFrame()
        } else if (!document.body.contains(this.#el)) {
            document.body.appendChild(this.#el)
        }
        if (this.#content?.[0] !== reason) return

        this.#el && (this.#el.style.visibility = 'visible')
        await this.#sl.lock()
        this.#iframe && (this.#iframe.style.visibility = 'visible')
        this.#notify('reason', reason)
    }

    #hide() {
        this.#content = undefined
        this.#observer?.disconnect()
        this.#el && (this.#el.style.visibility = 'hidden')
        this.#sl.unlock()
        this.#iframe && (this.#iframe.style.visibility = 'hidden')
        this.#notify('reason', undefined)
    }
}

export default ModalManager
