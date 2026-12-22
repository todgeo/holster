// Holster: with the Navigation API the watcher reacts to its events and runs
// no 500 ms URL poll.
import type Dispatcher from '@cs/dispatcher'
import type LocationWatcher from '@cs/location-watcher'

const createDispatcher = (): Dispatcher => ({
    register: rstest.fn(() => ({}) as unknown as Dispatcher),
}) as unknown as Dispatcher

describe('LocationWatcher with the Navigation API', () => {
    let watcher: typeof LocationWatcher
    const navigation = new EventTarget()

    beforeAll(async () => {
        rstest.useFakeTimers({ toFake: ['setInterval'] });
        (globalThis as { navigation?: EventTarget }).navigation = navigation
        watcher = (await import('@cs/location-watcher')).default
        await watcher.init(createDispatcher())
    })

    afterAll(() => {
        delete (globalThis as { navigation?: EventTarget }).navigation
        rstest.useRealTimers()
    })

    test('starts no polling timer', () => {
        expect(rstest.getTimerCount()).toBe(0)
    })

    test('a same-document navigation is picked up from currententrychange', async () => {
        const handler = rstest.fn()
        watcher.onCurrChange(handler)
        history.pushState({}, '', '/spa-route')
        navigation.dispatchEvent(new Event('currententrychange'))
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(handler).toHaveBeenCalledTimes(1)
        expect(watcher.url).toBe(`${window.location.origin}/spa-route`)
    })
})
