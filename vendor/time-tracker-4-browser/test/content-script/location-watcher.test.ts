import type Dispatcher from '@cs/dispatcher'
import type LocationWatcher from '@cs/location-watcher'

const createDispatcher = (): Dispatcher => ({
    register: rstest.fn(() => ({}) as unknown as Dispatcher),
}) as unknown as Dispatcher

describe('LocationWatcher', () => {
    let watcher: typeof LocationWatcher

    beforeAll(async () => {
        rstest.useFakeTimers({ toFake: ['setInterval'] })
        watcher = (await import('@cs/location-watcher')).default
    })

    beforeEach(async () => {
        history.replaceState({}, '', '/')
        await rstest.advanceTimersByTimeAsync(500)
        await watcher.init(createDispatcher())
    })

    afterAll(() => {
        rstest.clearAllTimers()
        rstest.useRealTimers()
    })

    test('pushState triggers handler on the next URL check', async () => {
        const handler = rstest.fn()
        watcher.onCurrChange(handler)

        history.pushState({}, '', '/page-a')
        await rstest.advanceTimersByTimeAsync(500)

        expect(handler).toHaveBeenCalledTimes(1)
        expect(watcher.url).toBe(`${window.location.origin}/page-a`)
    })

    test('replaceState triggers handler on the next URL check', async () => {
        const handler = rstest.fn()
        watcher.onCurrChange(handler)

        history.replaceState({}, '', '/page-b')
        await rstest.advanceTimersByTimeAsync(500)

        expect(handler).toHaveBeenCalledTimes(1)
        expect(watcher.url).toBe(`${window.location.origin}/page-b`)
    })

    test('popstate still triggers handler', async () => {
        const rootUrl = window.location.href
        history.pushState({}, '', '/page-a')
        await rstest.advanceTimersByTimeAsync(500)
        const handler = rstest.fn()
        watcher.onCurrChange(handler)

        const popstate = new Promise<void>(resolve => {
            window.addEventListener('popstate', () => resolve(), { once: true })
        })
        history.back()
        await popstate
        await rstest.advanceTimersByTimeAsync(500)

        expect(handler).toHaveBeenCalledTimes(1)
        expect(watcher.url).toBe(rootUrl)
    })
})
