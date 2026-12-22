// Holster: batched focus-time reports and no timer while paused.
type Listener = () => void

class FakeDetector {
    paused = false
    #listeners: Listener[] = []
    onPauseChange(listener: Listener) { this.#listeners.push(listener) }
    set(paused: boolean) {
        this.paused = paused
        this.#listeners.forEach(l => l())
    }
}

const detectors = {
    idle: new FakeDetector(),
    visible: new FakeDetector(),
    manual: new FakeDetector(),
}

rstest.mock('@cs/tracker/normal/pause/idle-detector', () => ({ default: class { constructor() { return detectors.idle } } }))
rstest.mock('@cs/tracker/normal/pause/doc-visible-detector', () => ({ default: class { constructor() { return detectors.visible } } }))
rstest.mock('@cs/tracker/normal/pause/manual-pause-detector', () => ({ default: class { constructor() { return detectors.manual } } }))

import NormalTracker from '@cs/tracker/normal'
import type LimitState from '@cs/limit/manager/state'

describe('NormalTracker (Holster batching)', () => {
    let reports: tt4b.core.Event[]
    let limit: FakeDetector

    beforeEach(() => {
        rstest.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
        rstest.setSystemTime(1_000_000)
        reports = []
        limit = new FakeDetector()
        Object.values(detectors).forEach(d => { d.paused = false })
    })

    afterEach(() => {
        rstest.clearAllTimers()
        rstest.useRealTimers()
    })

    const start = () => new NormalTracker({ onReport: ev => { reports.push(ev) } })
        .init(limit as unknown as LimitState)

    test('reports every five seconds instead of every second', async () => {
        start()
        await rstest.advanceTimersByTimeAsync(4000)
        expect(reports).toHaveLength(0)
        await rstest.advanceTimersByTimeAsync(1000)
        expect(reports).toEqual([{ start: 1_000_000, end: 1_005_000, ignoreTabCheck: false }])
        await rstest.advanceTimersByTimeAsync(5000)
        expect(reports[1]).toEqual({ start: 1_005_000, end: 1_010_000, ignoreTabCheck: false })
    })

    test('pausing reports the pending time at once and stops the timer', async () => {
        start()
        await rstest.advanceTimersByTimeAsync(2000)
        rstest.setSystemTime(1_002_400)
        detectors.visible.set(true)
        await Promise.resolve()
        expect(reports).toEqual([{ start: 1_000_000, end: 1_002_400, ignoreTabCheck: true }])
        expect(rstest.getTimerCount()).toBe(0)

        await rstest.advanceTimersByTimeAsync(60_000)
        expect(reports).toHaveLength(1)
    })

    test('resuming starts measuring from the resume time', async () => {
        start()
        detectors.visible.set(true)
        await rstest.advanceTimersByTimeAsync(30_000)
        detectors.visible.set(false)
        await rstest.advanceTimersByTimeAsync(5000)
        expect(reports.at(-1)).toEqual({ start: 1_030_000, end: 1_035_000, ignoreTabCheck: false })
    })

    test('a page that starts hidden runs no timer', () => {
        detectors.visible.paused = true
        start()
        expect(rstest.getTimerCount()).toBe(0)
    })

    test('a window blur reports the focused time before it', async () => {
        start()
        await rstest.advanceTimersByTimeAsync(3000)
        window.dispatchEvent(new Event('blur'))
        await Promise.resolve()
        expect(reports).toEqual([{ start: 1_000_000, end: 1_003_000, ignoreTabCheck: true }])
    })

    test('a gap (sleep, throttling) keeps the time measured before it', async () => {
        start()
        await rstest.advanceTimersByTimeAsync(3000)
        rstest.setSystemTime(Date.now() + 10_000)
        await rstest.advanceTimersByTimeAsync(1000)
        expect(reports).toEqual([{ start: 1_000_000, end: 1_003_000, ignoreTabCheck: true }])
    })
})
