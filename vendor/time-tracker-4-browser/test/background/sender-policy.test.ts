import { isAllowedSender } from '@/background/sender-policy'

const BASE = 'chrome-extension://mock_runtime_id/'

describe('Holster tracker sender policy', () => {
    beforeAll(() => {
        (chrome.runtime as unknown as { getURL: (path: string) => string }).getURL = path => BASE + path
    })

    const page = { id: 'mock_runtime_id', url: `${BASE}static/app.html` }
    const contentScript = { id: 'mock_runtime_id', url: 'https://example.com/', tab: { id: 3 } as ChromeTab }

    test('extension pages may make every request', () => {
        expect(isAllowedSender('immigration.import', {}, page)).toBe(true)
        expect(isAllowedSender('stat.batchDelete', [], page)).toBe(true)
        expect(isAllowedSender('focus.action', { config: {} }, page)).toBe(true)
    })

    test('the limit modal frame inside a tab is an extension page', () => {
        const frame = { ...page, url: `${BASE}static/limit.html`, tab: { id: 3 } as ChromeTab }
        expect(isAllowedSender('option.set', {}, frame)).toBe(true)
    })

    test('content scripts only get the requests they need', () => {
        for (const code of ['track.time', 'site.current', 'option.get', 'limit.list', 'cs.injected'] as const) {
            expect(isAllowedSender(code, undefined, contentScript)).toBe(true)
        }
        for (const code of ['immigration.import', 'stat.batchDelete', 'option.set', 'site.delete', 'cate.delete', 'limit.delete'] as const) {
            expect(isAllowedSender(code as tt4b.mq.ReqCode, undefined, contentScript)).toBe(false)
        }
    })

    test('content scripts can only stop a focus session', () => {
        expect(isAllowedSender('focus.action', 'stop', contentScript)).toBe(true)
        expect(isAllowedSender('focus.action', 'start', contentScript)).toBe(false)
        expect(isAllowedSender('focus.action', { config: {} } as unknown, contentScript)).toBe(false)
    })

    test('other extensions are refused', () => {
        expect(isAllowedSender('track.time', undefined, { ...contentScript, id: 'other' })).toBe(false)
        expect(isAllowedSender('option.get', undefined, { id: 'other', url: `${BASE}static/app.html` })).toBe(false)
    })

    test('a page URL that only looks like the extension is not an extension page', () => {
        const lookalike = { id: 'mock_runtime_id', url: 'https://evil.example/chrome-extension://mock_runtime_id/' }
        expect(isAllowedSender('immigration.import', {}, lookalike)).toBe(false)
    })
})
