import { IS_FIREFOX } from '@util/constant/environment'
import { MILL_PER_SECOND } from '@util/time'

const DEFAULT_INTERVAL = 30
// Holster: Chrome and Safari service workers stop about 30 s after their last
// event, so buffered data is flushed well before that.
const SERVICE_WORKER_INTERVAL = 20

/**
 * Buffers writes and stores them in one batch per interval.
 *
 * Holster: upstream only did this on Firefox. Every browser now batches, so
 * the period statistics (kept in chrome.storage.local, whose every write is
 * broadcast to each tab listening for storage changes) are written at most
 * once per interval instead of on every tracked second.
 */
export abstract class FirefoxThrottler<T> {
    private data: T[] = []

    constructor(intervalSec?: number) {
        intervalSec = IS_FIREFOX
            // it's safety to use setInterval with 60sec interval
            // bcz the sw will be unloaded if no events in 10 minutes
            ? Math.min(intervalSec ?? DEFAULT_INTERVAL, 60)
            : Math.min(intervalSec ?? SERVICE_WORKER_INTERVAL, SERVICE_WORKER_INTERVAL)

        setInterval(() => {
            const toSave = [...this.data]
            this.data = []
            if (!toSave.length) return
            this.doStore(toSave)
        }, intervalSec * MILL_PER_SECOND)
    }

    protected abstract doStore(data: T[]): void

    protected save(data: T[]): void {
        this.data.push(...data)
    }
}
