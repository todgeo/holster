import { assertSafeObjectKeys } from './lang'

type Check = (value: unknown) => boolean
const boolean: Check = value => typeof value === 'boolean'
const text: Check = value => typeof value === 'string'
const number: Check = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
const oneOf = (...values: unknown[]): Check => value => values.includes(value)

// New options are private until explicitly added here. Credentials and remote
// backup/notification configuration never travel in a preferences export.
const PORTABLE_OPTIONS = {
    displayBadgeText: boolean, badgeBgColor: text, locale: text, printInConsole: boolean,
    darkMode: oneOf('default', 'on', 'off', 'timed'),
    darkModeTimeStart: number, darkModeTimeEnd: number, chartAnimationDuration: number,
    autoPauseTracking: boolean, autoPauseInterval: number, countLocalFiles: boolean,
    countTabGroup: boolean, weekStart: oneOf('default', 1, 2, 3, 4, 5, 6, 7),
    storage: oneOf('classic', 'indexed_db'),
    limitDelayDuration: number, limitPrompt: text,
    limitLevel: oneOf('nothing', 'password', 'verification', 'strict', '2fa'),
    limitVerifyDifficulty: oneOf('easy', 'hard', 'disgusting'),
    limitReminder: boolean, limitReminderDuration: number, limitCountdown: boolean,
    chartDecal: boolean,
} satisfies Partial<Record<keyof tt4b.option.AllOption, Check>>

export function portableOptions(value: unknown): Partial<tt4b.option.AllOption> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Invalid settings file format')
    }
    assertSafeObjectKeys(value)
    const result: Record<string, unknown> = {}
    for (const [key, check] of Object.entries(PORTABLE_OPTIONS)) {
        if (!Object.hasOwn(value, key)) continue
        const setting = (value as Record<string, unknown>)[key]
        if (setting === undefined) continue
        if (!check(setting)) throw new Error(`Invalid setting: ${key}`)
        result[key] = setting
    }
    return result as Partial<tt4b.option.AllOption>
}
