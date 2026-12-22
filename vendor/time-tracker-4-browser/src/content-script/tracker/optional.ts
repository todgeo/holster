import { trySendMsg2Runtime } from '@api/sw/common'
import audible from '@cs/audible'
import locationWatcher from '@cs/location-watcher'

const INTERVAL = 500

export default class OptionalTracker {
    #start: number = Date.now()
    #timer?: ReturnType<typeof setInterval>

    init() {
        locationWatcher.onCurrChange(() => {
            this.#timer !== undefined && this.#tick()
            this.#sync()
        })
        this.#sync()
    }

    // Holster: the 500 ms timer only runs on sites with run-time or media-time
    // tracking switched on; everywhere else this tracker costs nothing.
    #sync() {
        const { run, media } = locationWatcher.current?.normal.options ?? {}
        const needed = !!(run || media) && !locationWatcher.isWhite
        if (needed && this.#timer === undefined) {
            this.#start = Date.now()
            this.#timer = setInterval(() => this.#tick(), INTERVAL)
        } else if (!needed && this.#timer !== undefined) {
            clearInterval(this.#timer)
            this.#timer = undefined
        }
    }

    async #tick() {
        const now = Date.now()
        const start = this.#start
        this.#start = now

        const { isWhite, current, host } = locationWatcher
        if (isWhite) return

        const event: tt4b.core.Event = { start, end: now, ignoreTabCheck: false, host }
        const { run, media } = current?.normal.options ?? {}

        run && await trySendMsg2Runtime('track.runTime', event)
        media && audible.on && await trySendMsg2Runtime('track.mediaTime', event)
    }
}
