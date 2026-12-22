// Holster: avoid repeat toolbar writes without caching past a navigation.
import type MessageDispatcher from '@bg/message-dispatcher'

const writeBadge = rstest.fn(async (_text: string, _tabId?: number) => true)
const focusState: { badge: string | null } = { badge: null }
let focusTime = 9000
let onUpdated: (tabId: number, change: ChromeTabUpdatedInfo, tab: Partial<ChromeTab>) => Promise<void>
let onRemoved: (tabId: number) => void

rstest.mock('@api/chrome/action', () => ({
    setBadgeText: (...args: Parameters<typeof writeBadge>) => writeBadge(...args),
    setBadgeBgColor: async () => {},
}))
rstest.mock('@api/chrome/tab', () => ({
    listTabs: async () => [],
    onTabUpdated: (listener: typeof onUpdated) => { onUpdated = listener },
}))
rstest.mock('@api/chrome/window', () => ({
    getLastFocusedId: async () => -1,
    isNoneWindowId: (id: number) => id === -1,
    onWindowFocusChanged: () => {},
}))
rstest.mock('@service/focus/holder', () => ({ default: { get badge() { return focusState.badge } } }))
rstest.mock('@service/site-service/holder', () => ({ default: { isWhitelist: async () => false } }))
rstest.mock('@bg/database/stat-database', () => ({ default: { get: async () => ({ focus: focusTime }) } }))
rstest.mock('@service/components/option-holder', () => ({
    default: {
        get: async () => ({ displayBadgeText: true, countLocalFiles: false }),
        addChangeListener: () => {},
    },
}))

import badgeManager from '@bg/badge-manager'

beforeAll(async () => {
    rstest.stubGlobal('chrome', {
        ...chrome,
        tabs: { onRemoved: { addListener: (listener: typeof onRemoved) => { onRemoved = listener } } },
    })
    await badgeManager.init({ register() {} } as unknown as MessageDispatcher)
})

afterAll(() => rstest.unstubAllGlobals())

beforeEach(() => {
    writeBadge.mockClear()
    focusState.badge = null
    focusTime = 9000
})

test('deduplicates per tab and refreshes after navigation, reload and removal', async () => {
    const first = { tabId: 4, url: 'https://example.com/' }
    const second = { tabId: 8, url: first.url }
    await badgeManager.updateFocus(first)
    await badgeManager.render()
    await badgeManager.updateFocus(second)
    await badgeManager.updateFocus(first)
    expect(writeBadge.mock.calls).toEqual([['9s', 4], ['9s', 8]])

    const newUrl = 'https://example.com/new'
    await onUpdated(4, { url: newUrl }, { active: true })
    await onUpdated(8, { status: 'loading' }, { active: false })
    await badgeManager.updateFocus(second)
    onRemoved(8)
    await badgeManager.updateFocus(second)
    focusTime = 14000
    await badgeManager.render()
    expect(writeBadge.mock.calls.slice(2)).toEqual([['9s', 4], ['9s', 8], ['9s', 8], ['14s', 8]])
})

test('keeps global and per-tab writes distinct and retries a failed write', async () => {
    const target = { tabId: 12, url: 'https://example.com/' }
    focusState.badge = '9s'
    await badgeManager.render()
    await badgeManager.render()
    focusState.badge = null
    writeBadge.mockResolvedValueOnce(false)
    await badgeManager.updateFocus(target)
    await badgeManager.render()
    await badgeManager.render()
    expect(writeBadge.mock.calls).toEqual([['9s', undefined], ['9s', 12], ['9s', 12]])
})
