import type { LimitReason, Reason } from './types'

// The request identifies the rule; its fields never authorize the operation.
export function currentDelayReason(request: unknown, current: Reason | undefined): LimitReason | undefined {
    if (!current || current.type === 'FOCUS' || current.allowDelay !== true) return
    if (!request || typeof request !== 'object' || Array.isArray(request)) return
    const supplied = request as Partial<LimitReason>
    if (supplied.type !== current.type || supplied.id !== current.id ||
        supplied.allowDelay !== true || (supplied.delayCount ?? 0) !== (current.delayCount ?? 0)) return
    return current
}

export function isSameReason(a: Reason, b: Reason): boolean {
    if (a.type === 'FOCUS' && b.type === 'FOCUS') {
        // There is at most one focus reason, so just return true
        return true
    }
    if (a.type === 'FOCUS' || b.type === 'FOCUS') return false

    if (a?.id !== b?.id || a?.type !== b?.type) return false
    if (a?.type === 'DAILY' || a?.type === 'VISIT') {
        // Need judge allow delay
        if (a?.allowDelay !== b?.allowDelay) return false
    }
    return true
}

export async function exitFullscreen(): Promise<void> {
    if (!document?.fullscreenElement) return
    if (!document?.exitFullscreen) return
    try {
        await document.exitFullscreen()
    } catch (e) {
        console.warn('Failed to exit fullscreen', e)
    }
}
