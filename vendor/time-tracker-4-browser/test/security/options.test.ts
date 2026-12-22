import { getOption, setOption } from '@api/sw/option'
import { exportSettings, importSettings } from '@app/components/Option/export-import'
import { defaultOption } from '@util/constant/option'
import { exportJson } from '@util/file'
import { mergeObject } from '@util/lang'

rstest.mock('@api/sw/option', () => ({ getOption: rstest.fn(), setOption: rstest.fn() }))
rstest.mock('@util/file', () => ({ exportJson: rstest.fn(), deserialize: JSON.parse }))

const currentOptions = () => ({
    ...defaultOption(), limitLevel: 'password' as const, limitPassword: 'local-password',
    backupAuths: { gist: 'private-token' }, backupLogin: { github: { psw: 'provider-password' } },
    backupExts: { custom: 'https://secret-endpoint.test/token' },
    notificationEndpoint: 'https://private-endpoint.test', notificationAuthToken: 'callback-token',
}) as unknown as tt4b.option.DefaultOption

beforeEach(() => {
    rstest.clearAllMocks()
    rstest.mocked(getOption).mockResolvedValue(currentOptions())
})

test('export contains preferences, never passwords, endpoints or unknown fields', async () => {
    const current = { ...currentOptions(), futureSecret: 'future-token' }
    rstest.mocked(getOption).mockResolvedValue(current)
    await exportSettings()
    const payload = rstest.mocked(exportJson).mock.calls[0]![0]
    expect(payload.settings.limitLevel).toBe('password')
    expect(payload.settings.autoPauseTracking).toBe(true)
    for (const secret of ['local-password', 'private-token', 'provider-password', 'secret-endpoint', 'private-endpoint', 'callback-token', 'future-token']) {
        expect(JSON.stringify(payload)).not.toContain(secret)
    }
    expect(current.limitPassword).toBe('local-password')
})

test('normal and legacy imports retain the local credentials', async () => {
    await importSettings(JSON.stringify({ settings: {
        darkMode: 'on', autoPauseInterval: 120, limitLevel: 'password',
        limitPassword: 'imported-password', backupAuths: { gist: 'imported-token' },
        clientName: 'another-machine', notificationAuthToken: 'imported-notification',
    } }))
    const saved = rstest.mocked(setOption).mock.calls[0]![0]
    expect(saved.darkMode).toBe('on')
    expect(saved.autoPauseInterval).toBe(120)
    expect(saved.limitPassword).toBe('local-password')
    expect(saved.backupAuths).toEqual(currentOptions().backupAuths)
    expect(saved.notificationAuthToken).toBe('callback-token')
})

test('password mode cannot be imported into an unconfigured destination', async () => {
    rstest.mocked(getOption).mockResolvedValue(defaultOption())
    await expect(importSettings(JSON.stringify({ settings: { limitLevel: 'password' } }))).rejects.toThrow('Set a limit password')
    expect(setOption).not.toHaveBeenCalled()
})

test('settings import rejects invalid roots, invalid field types and dangerous keys', async () => {
    for (const settings of ['[]', '"text"', '42', '{"darkMode":{}}', '{"__proto__":{"polluted":true}}',
        '{"unused":{"constructor":{"prototype":{"polluted":true}}}}',
        '{"unused":[{"prototype":{"polluted":true}}]}']) {
        await expect(importSettings(`{"settings":${settings}}`)).rejects.toThrow()
    }
    expect(setOption).not.toHaveBeenCalled()
    expect(({} as any).polluted).toBeUndefined()
})

test('unsafe merges fail before partial mutation, including new branches and arrays', () => {
    for (const suffix of ['"__proto__":{"polluted":true}', '"fresh":{"constructor":{"prototype":{"polluted":true}}}',
        '"items":[{"__proto__":{"polluted":true}}]']) {
        const target = { stable: 1 }
        expect(() => mergeObject(target, JSON.parse(`{"stable":2,${suffix}}`))).toThrow()
        expect(target.stable).toBe(1)
        expect(({} as any).polluted).toBeUndefined()
    }
    const inherited = { nested: { untouched: true } }
    const target = Object.create(inherited)
    mergeObject(target, { nested: { own: true }, list: [1, 2] })
    expect(inherited.nested).toEqual({ untouched: true })
    expect(target.nested).toEqual({ own: true })
})
