import { trySendMsg2Runtime } from '@api/sw/common'
import { extractHostname } from '@util/pattern'
import Dispatcher from './dispatcher'

function getHost(): string {
    // For file protocol, window.location.host is empty
    return window.location.host || extractHostname(window.location.href).host
}

class LocationWatcher {
    url: string
    host: string
    current: tt4b.site.Current | undefined
    #currHandlers: NoArgCallback[] = []

    get isWhite(): boolean {
        return !!this.current?.white
    }

    private readonly handleChangeBound = this.handleChange.bind(this)

    constructor() {
        this.url = window.location.href
        this.host = getHost()

        // Initialize immediately to catch the initial fields
        window.addEventListener('popstate', this.handleChangeBound)
        window.addEventListener('hashchange', this.handleChangeBound)

        // Holster: the Navigation API reports same-document URL changes
        // (pushState/replaceState) as they happen. Browsers without it keep the
        // upstream fallback of checking the URL every 500 ms.
        const navigation = (globalThis as { navigation?: EventTarget }).navigation
        if (typeof navigation?.addEventListener === 'function') {
            navigation.addEventListener('currententrychange', this.handleChangeBound)
        } else {
            setInterval(this.handleChangeBound, 500)
        }
    }

    async init(dispatcher: Dispatcher) {
        await this.#syncCurrent()
        dispatcher.register('siteChanged', () => void this.#syncCurrent())
    }

    async #syncCurrent() {
        this.current = await trySendMsg2Runtime('site.current', this.url)
        this.#currHandlers.forEach(h => h())
    }

    private async handleChange(): Promise<void> {
        const nextUrl = window.location.href
        if (!nextUrl || nextUrl === this.url) return
        this.url = nextUrl
        this.host = getHost()
        await this.#syncCurrent()
    }

    onCurrChange(handler: NoArgCallback) {
        this.#currHandlers.push(handler)
    }
}

const locationWatcher = new LocationWatcher()
export default locationWatcher
