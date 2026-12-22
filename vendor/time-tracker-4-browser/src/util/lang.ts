import { isRecord } from './guard'

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

// Validate the entire input before mutating a target, including newly assigned
// branches and array entries that may be merged again later.
export function assertSafeObjectKeys(value: unknown, seen = new WeakSet<object>()): void {
    if (!value || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    for (const [key, child] of Object.entries(value)) {
        if (UNSAFE_KEYS.has(key)) throw new Error(`Unsafe object key: ${key}`)
        assertSafeObjectKeys(child, seen)
    }
}

export const mergeObject = <T extends Record<string, any>>(target: T, toMerge: Partial<T> | undefined): T => {
    if (toMerge === undefined) return target
    assertSafeObjectKeys(toMerge)
    return mergeOwnFields(target, toMerge)
}

const mergeOwnFields = <T extends Record<string, any>>(target: T, toMerge: Partial<T>): T => {
    Object.entries(toMerge).forEach(([k, v]) => {
        const oldV = Object.hasOwn(target, k) ? target[k] : undefined
        if (isRecord(v) && isRecord(oldV)) {
            (target as any)[k] = mergeOwnFields(oldV, v)
        } else {
            (target as any)[k] = v
        }
    })
    return target
}

export const anyChanged = <T>(newVal: T, oldVal: T, ...keys: (keyof T)[]): boolean =>
    keys.some(key => newVal[key] !== oldVal[key])

type Falsy = false | 0 | 0n | '' | null | undefined
export const truthy = <T extends Exclude<any, Falsy>>(...arr: (T | Falsy)[]): T[] =>
    arr.filter((e): e is T => Boolean(e))
