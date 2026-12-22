import BasePauseDetector from './base'

const TRACKING_PAUSE_KEY = '__holster_tt4b_paused'

export default class ManualPauseDetector extends BasePauseDetector {
    paused = false

    constructor() {
        super()
        void chrome.storage.local.get(TRACKING_PAUSE_KEY).then(data => {
            this.paused = data[TRACKING_PAUSE_KEY] === true
            this.notify()
        })
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || !changes[TRACKING_PAUSE_KEY]) return
            this.paused = changes[TRACKING_PAUSE_KEY].newValue === true
            this.notify()
        })
    }
}
