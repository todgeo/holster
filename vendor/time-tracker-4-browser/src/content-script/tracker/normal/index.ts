import type LimitState from '@cs/limit/manager/state'
import DocVisibleDetector from './pause/doc-visible-detector'
import IdleDetector from './pause/idle-detector'
import ManualPauseDetector from './pause/manual-pause-detector'
import type { PauseDetector } from './types'

const INTERVAL = 1000
// Holster: focus time is measured every second but reported in batches, so a
// visible tab wakes the background (and its storage writes) every few seconds
// instead of every second. Pausing (tab hidden, window blurred, idle, limit)
// reports the pending batch at once.
const REPORT_INTERVAL = 5000

type NormalTrackerOption = {
    onReport: (ev: tt4b.core.Event) => Awaitable<void>
    onResume?: NoArgCallback
    onPause?: NoArgCallback
}

/**
 * Normal tracker
 */
export default class NormalTracker {
    #start: number = Date.now()
    #detectors: PauseDetector[] = []
    #wasPaused: boolean
    #timer?: ReturnType<typeof setInterval>
    // Contiguous focus time measured but not yet reported
    #pending?: { start: number, end: number }

    constructor(private readonly option: NormalTrackerOption) {
        this.#wasPaused = this.paused
    }

    get paused() {
        return this.#detectors.some(d => d.paused)
    }

    init(state: LimitState) {
        const idle = new IdleDetector()
        const docVisible = new DocVisibleDetector()
        const manualPause = new ManualPauseDetector()
        this.#detectors.push(state, idle, docVisible, manualPause)
        this.#detectors.forEach(d => d.onPauseChange(() => this.#reconcile()))

        // Time before the window lost focus was focused time: report it now,
        // later batches are checked against the window state again.
        window.addEventListener('blur', () => !this.paused && this.#collect(true))
        window.addEventListener('pagehide', () => !this.paused && this.#collect(true))

        // Resume if idle before reloading
        this.#wasPaused = this.paused
        this.#wasPaused ? this.#stopTimer() : this.#resume()
    }

    #reconcile() {
        const now = this.paused
        if (now === this.#wasPaused) return
        this.#wasPaused = now
        now ? this.#pause() : this.#resume()
    }

    #startTimer() {
        if (this.#timer !== undefined) return
        // No timer at all while paused (hidden tabs, idle): nothing to measure.
        this.#timer = setInterval(() => !this.paused && this.#collect(), INTERVAL)
    }

    #stopTimer() {
        if (this.#timer === undefined) return
        clearInterval(this.#timer)
        this.#timer = undefined
    }

    async #collect(flush?: boolean) {
        const now = Date.now()
        const lastTime = this.#start
        this.#start = now
        const interval = now - lastTime
        if (interval <= 0 || interval > INTERVAL * 2) {
            // Invalid time (sleep, throttling): keep what was measured before it
            await this.#report(true)
            return
        }
        if (this.#pending) {
            this.#pending.end = now
        } else {
            this.#pending = { start: lastTime, end: now }
        }
        if (flush || this.#pending.end - this.#pending.start >= REPORT_INTERVAL) {
            await this.#report(!!flush)
        }
    }

    async #report(ignoreTabCheck: boolean) {
        const pending = this.#pending
        this.#pending = undefined
        if (!pending || pending.end <= pending.start) return
        const data: tt4b.core.Event = {
            start: pending.start,
            end: pending.end,
            ignoreTabCheck,
        }
        try {
            await this.option?.onReport?.(data)
        } catch (_) { }
    }

    #pause() {
        this.#stopTimer()
        this.option?.onPause?.()
        this.#collect(true)
    }

    #resume() {
        this.option?.onResume?.()
        this.#start = Date.now()
        this.#startTimer()
    }
}
