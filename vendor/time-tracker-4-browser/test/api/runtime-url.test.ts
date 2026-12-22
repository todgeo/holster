// Holster: the tracker's build is packaged under time-tracker/.
import { getIconUrl, getUrl } from '@api/chrome/runtime'
import { getAppPageUrl } from '@util/constant/url'

describe('tracker resource URLs (Holster package layout)', () => {
    beforeAll(() => {
        (chrome.runtime as unknown as { getURL: (path: string) => string }).getURL = path => `chrome-extension://id/${path}`
    })

    test('resolve inside the time-tracker folder', () => {
        expect(getUrl('static/limit.html')).toBe('chrome-extension://id/time-tracker/static/limit.html')
        expect(getUrl('/static/limit.html')).toBe('chrome-extension://id/time-tracker/static/limit.html')
        expect(getIconUrl()).toBe('chrome-extension://id/time-tracker/static/images/icon.png')
        expect(getAppPageUrl('/data/report')).toBe('chrome-extension://id/time-tracker/static/app.html#/data/report')
    })
})
