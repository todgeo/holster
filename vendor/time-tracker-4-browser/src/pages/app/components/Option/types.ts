export type OptionCategory = 'appearance' | 'tracking' | 'limit' | 'accessibility'

export interface CategoryInstance {
    reset(): Promise<void> | void
}
