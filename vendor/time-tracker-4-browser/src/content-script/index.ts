/**
 * Copyright (c) 2021 Hengyang Zhang
 *
 * This software is released under the MIT License.
 * https://opensource.org/licenses/MIT
 */

import { trySendMsg2Runtime } from '@api/sw/common'
import { initLocale } from "@i18n"
import audible from './audible'
import Dispatcher from './dispatcher'
import processLimit from "./limit"
import LimitState from './limit/manager/state'
import locationWatcher from './location-watcher'
import printInfo from "./printer"
import TimelineCollector from './timeline'
import NormalTracker from "./tracker/normal"
import OptionalTracker from './tracker/optional'

// Holster: the "already injected" marker lives in this extension's isolated
// world instead of a DOM element. The upstream <span id="...+runtime id">
// told every website the extension's ID.
const FLAG_KEY = '__holsterTrackerInjected'

function getOrSetFlag(): boolean {
    const scope = globalThis as typeof globalThis & { [FLAG_KEY]?: boolean }
    if (scope[FLAG_KEY]) return true
    scope[FLAG_KEY] = true
    return false
}

async function main() {
    // Private tabs can use the rest of Holster without starting the tracker.
    if (chrome.extension?.inIncognitoContext) return
    // Holster: one tracker per frame. Holster's content registry injects this
    // script into open tabs when tracking, a limit rule or a focus session
    // turns it on, and a tab can still run the instance from before it was
    // turned off; a second NormalTracker would report the same time twice.
    if (getOrSetFlag()) return
    const dispatcher = new Dispatcher()
    await audible.init(dispatcher)
    const limitState = new LimitState()

    await locationWatcher.init(dispatcher)

    // Execute in every injection
    new NormalTracker({
        onReport: async data => void (!locationWatcher.isWhite && await trySendMsg2Runtime('track.time', data)),
        onResume: () => trySendMsg2Runtime('cs.trackingPauseChanged', false),
        onPause: () => trySendMsg2Runtime('cs.trackingPauseChanged', true),
    }).init(limitState)
    new OptionalTracker().init()

    await initLocale()
    await processLimit(limitState, dispatcher)
    if (locationWatcher.isWhite) return

    await printInfo()
    new TimelineCollector().init()

    // Increase visit count at the end
    await trySendMsg2Runtime('cs.injected')
}

void main()
