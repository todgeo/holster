import { onInstalled } from "@api/chrome/runtime"
import { executeScript } from "@api/chrome/script"
import { listTabs } from "@api/chrome/tab"
import { updateInstallTime } from "@service/meta-service"
import { IS_FROM_STORE, isNotTrackable } from "@util/constant/environment"
import versionManager from './version'

async function onFirstInstall() {
    updateInstallTime(Date.now())
}

async function reloadContentScript() {
    const files = chrome.runtime.getManifest().content_scripts?.[0]?.js
    if (!files?.length) return
    const tabs = await listTabs()
    tabs.filter(({ url }) => url && !isNotTrackable(url))
        .forEach(({ id: tabId }) => tabId && executeScript(tabId, files))
}

export function initAfterInstalled() {
    onInstalled(async reason => {
        reason === "install" && await onFirstInstall()
        // Reload content-script
        IS_FROM_STORE && await reloadContentScript()
        // Initialize with version
        versionManager.handle(reason)
    })
}
