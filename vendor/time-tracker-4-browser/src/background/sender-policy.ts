/**
 * Holster: which extension contexts may make which tracker requests.
 */

/**
 * Requests a content script may make. Content scripts run inside web
 * pages, so a compromised page process could send anything they can; only the
 * tracker's own extension pages (dashboard, popup, limit modal) get the rest
 * (import, delete, options, categories, ...).
 */
const CONTENT_SCRIPT_CODES: ReadonlySet<tt4b.mq.ReqCode> = new Set<tt4b.mq.ReqCode>([
    'cs.getAudible', 'cs.injected', 'cs.trackingPauseChanged',
    'focus.current', 'focus.getPreset', 'focus.action',
    'limit.delay', 'limit.list',
    'option.get', 'site.current', 'stat.today',
    'timeline.tick', 'track.time', 'track.runTime', 'track.mediaTime',
])

function isExtensionPage(sender: ChromeMessageSender): boolean {
    if (sender?.id !== chrome.runtime.id || typeof sender.url !== 'string') return false
    return sender.url.startsWith(chrome.runtime.getURL(''))
}

export function isAllowedSender(code: tt4b.mq.ReqCode, data: unknown, sender: ChromeMessageSender): boolean {
    if (isExtensionPage(sender)) return true
    if (sender?.id !== chrome.runtime.id || !CONTENT_SCRIPT_CODES.has(code)) return false
    // The limit overlay can only end a running focus session.
    if (code === 'focus.action') return data === 'stop'
    return true
}
