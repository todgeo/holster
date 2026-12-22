/**
 * Copyright (c) 2021 Hengyang Zhang
 *
 * This software is released under the MIT License.
 * https://opensource.org/licenses/MIT
 */

import { setBadgeBgColor, setBadgeText } from "@api/chrome/action"
import { listTabs, onTabUpdated } from "@api/chrome/tab"
import { getLastFocusedId, isNoneWindowId, onWindowFocusChanged } from "@api/chrome/window"
import focusHolder from '@service/focus/holder'
import siteHolder from '@service/site-service/holder'
import { IS_MOBILE, isNotTrackable } from "@util/constant/environment"
import { extractHostname } from "@util/pattern"
import { MILL_PER_HOUR, MILL_PER_MINUTE, MILL_PER_SECOND } from "@util/time"
import statDatabase from "./database/stat-database"
import type MessageDispatcher from './message-dispatcher'
import optionHolder from "./service/components/option-holder"

type BadgeLocation = {
    /**
     * The tab id of badge text show display with
     */
    tabId: number
    /**
     * The url of tab
     */
    url: string
}

function mill2Str(milliseconds: number) {
    if (milliseconds < MILL_PER_MINUTE) {
        // no more than 1 minutes
        return `${Math.round(milliseconds / MILL_PER_SECOND)}s`
    } else if (milliseconds < MILL_PER_HOUR) {
        // no more than 1 hour
        return `${Math.round(milliseconds / MILL_PER_MINUTE)}m`
    } else {
        const hours = milliseconds / MILL_PER_HOUR
        return hours < 10 ? `${hours.toFixed(1)}h` : `${Math.round(hours)}h`
    }
}

async function findActiveTab(windowId?: number): Promise<BadgeLocation | undefined> {
    windowId ??= await getLastFocusedId()
    if (isNoneWindowId(windowId)) return undefined
    const tabs = await listTabs({ windowId, active: true })
    // Fix #131 — Edge can return two active tabs (e.g. edge://newtab/).
    for (const { id: tabId, url, incognito } of tabs) {
        if (incognito || !tabId || !url || isNotTrackable(url)) continue
        return { tabId, url }
    }
    return undefined
}

class BadgeManager {
    #pausedTabId: number | undefined
    #current: BadgeLocation | undefined
    #visible = false
    #countLocalFiles = false
    #badgeText = new Map<number | undefined, { text: string }>()
    #renderVersion = 0

    async init(messageDispatcher: MessageDispatcher) {
        if (IS_MOBILE) return // do nothing on Android/iOS, since badge text is not supported

        onTabUpdated(async (tabId, { url, status }, { active, incognito }) => {
            if (url || status === 'loading') this.invalidateTabBadge(tabId)
            if (!active || !url) return
            if (incognito) {
                this.#current = undefined
                await this.writeBadgeText('', tabId)
                return
            }
            this.#current = { tabId, url }
            await this.render()
        })
        chrome.tabs.onRemoved.addListener(tabId => this.invalidateTabBadge(tabId))

        const option = await optionHolder.get()
        await this.processOption(option)
        optionHolder.addChangeListener(opt => this.processOption(opt))
        messageDispatcher.register('cs.trackingPauseChanged', (isPaused, sender) => {
            const tabId = sender?.tab?.id
            void (isPaused ? this.pause(tabId) : this.resume(tabId))
        })
        onWindowFocusChanged(async windowId => {
            this.#current = await findActiveTab(windowId)
            await this.render()
        })
        await this.updateFocus()
    }

    private async pause(tabId?: number) {
        if (typeof tabId !== 'number') return
        this.#pausedTabId = tabId
        await this.render()
    }

    private async resume(tabId?: number) {
        if (typeof this.#pausedTabId !== 'number') return
        if (typeof tabId !== 'number' || this.#pausedTabId !== tabId) return
        this.#pausedTabId = undefined
        await this.render()
    }

    async updateFocus(target?: BadgeLocation) {
        this.#current = target ?? await findActiveTab()
        await this.render()
    }

    private async processOption(option: tt4b.option.DefaultOption) {
        const { displayBadgeText, badgeBgColor, countLocalFiles } = option

        const changed = this.#visible !== displayBadgeText || this.#countLocalFiles !== countLocalFiles
        this.#countLocalFiles = countLocalFiles
        this.#visible = displayBadgeText

        if (!this.#visible) {
            // Cancel a render that was reading stats when visibility changed.
            this.#renderVersion++
            for (const { id } of await listTabs()) {
                if (this.#visible) break
                if (id != null) await this.writeBadgeText('', id)
            }
        } else {
            await setBadgeBgColor(badgeBgColor)
            if (changed) await this.render()
        }
    }

    async render(): Promise<void> {
        const version = ++this.#renderVersion
        const focusBadge = focusHolder.badge
        if (focusBadge) {
            // Set focus badge with for all tabs
            return await this.writeBadgeText(focusBadge)
        }
        const target = this.#current
        const badgeText = await this.resolveBadgeText(target)
        if (version === this.#renderVersion) await this.writeBadgeText(badgeText, target?.tabId)
    }

    private invalidateTabBadge(tabId: number) {
        // The browser clears per-tab text on navigation, including reloads.
        this.#badgeText.delete(tabId)
        if (this.#current?.tabId === tabId) this.#renderVersion++
    }

    private async writeBadgeText(text: string, tabId?: number) {
        if (this.#badgeText.get(tabId)?.text === text) return
        const update = { text }
        this.#badgeText.set(tabId, update)
        let applied = false
        try {
            applied = await setBadgeText(text, tabId)
        } finally {
            if (!applied && this.#badgeText.get(tabId) === update) this.#badgeText.delete(tabId)
        }
    }

    private async resolveBadgeText(target?: BadgeLocation): Promise<string> {
        if (!target || !this.#visible) return ''
        const { url, tabId } = target
        if (isNotTrackable(url)) return '∅'
        const { host, protocol } = extractHostname(url)
        if (protocol === 'file' && !this.#countLocalFiles) return '∅'
        if (await siteHolder.isWhitelist(host, url)) return 'W'
        if (this.#pausedTabId === tabId) return 'P'
        const { focus } = await statDatabase.get(host, new Date())
        return mill2Str(focus)
    }
}

const badgeManager = new BadgeManager()

export default badgeManager
