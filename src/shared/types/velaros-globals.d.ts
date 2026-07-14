/**
 * VelarOS 各包共用的全局 TypeScript 声明（单一数据源）。
 *
 * - 各包 `src/velaros-globals.d.ts`（于 `packages/<name>/src/`）仅三斜杠引用本文件，避免重复维护。
 * - 构建后由 `scripts/build/copy-velaros-globals-to-dist.mjs` 复制到各包 `dist/velaros-globals.d.ts`，随 npm `files`/`dist` 一起发布。
 *
 * 全局空占位：`undefined` 与 `null`。
 * 新代码优先用 `undefined`；仅在 JSON／IPC、DOM/React ref、序列化必须用 `null` 时写 `null`。
 */
type Nullish = undefined | null
type Nullable<T> = T | null
type PlainObject = Record<string, unknown>
type JsonStringifyReplacerValue =
  | ((this: any, key: string, value: any) => any)
  | Array<string | number>
type JsonStringifyReplacer = Nullable<JsonStringifyReplacerValue>

type LooseOptional<T> = T | Nullish

interface GlobalAppError extends Error {
  readonly code: string
  readonly cause?: unknown
  readonly context: Record<string, unknown>
}

interface GlobalAppErrorConstructor {
  new (code: string, message: string, cause?: unknown, context?: Record<string, unknown>): GlobalAppError
  from(error: unknown, code?: string): GlobalAppError
  getMessage(error: unknown): string
  fromJSON(error: { code: string; message: string; context?: Record<string, unknown> }): GlobalAppError
}

interface JSON {
  stringifyPretty(
    value: any,
    replacer?: JsonStringifyReplacer,
    space?: string | number,
  ): string
}

declare var AppError: GlobalAppErrorConstructor
declare function toNullable<T>(value: LooseOptional<T>): Nullable<T>
declare function toOptional<T>(value: LooseOptional<T>): T | undefined
declare function optionalWhen<T>(
  guard: (value: unknown) => value is T,
  value: unknown,
): T | undefined
declare function optionalWhen<T, F>(
  guard: (value: unknown) => value is T,
  value: unknown,
  fallback: F,
): T | F
declare function optionalWhen<T>(condition: unknown, value: T): T | undefined
declare function optionalWhen<T, F>(condition: unknown, value: T, fallback: F): T | F
declare function optionalWhenLazy<T>(condition: unknown, value: () => T): T | undefined
declare function mapDefined<T, R>(value: T | undefined, map: (value: T) => R): R | undefined

declare function isNull(value: unknown): value is null
declare function isNotNull<T>(value: Nullable<T>): value is T
declare function isUndefined(value: unknown): value is undefined
declare function isNotUndefined<T>(value: T | undefined): value is T
declare function isPresent<T>(value: T): value is NonNullable<T>
declare function isBoolean(value: unknown): value is boolean
declare function isTrue(value: unknown): value is true
declare function isFalse(value: unknown): value is false
declare function isString(value: unknown): value is string
declare function isNonBlankString(value: unknown): value is string
declare function trimmedStringOrEmpty(value: unknown): string
declare function isNumber(value: unknown): value is number
declare function isPositiveNumber(value: unknown): value is number
declare function numberOrNull(value: unknown): Nullable<number>
declare function isFiniteNumber(value: unknown): value is number
declare function isFunction(value: unknown): value is Function
declare function isBigInt(value: unknown): value is bigint
declare function isSymbol(value: unknown): value is symbol
declare function isObject(value: unknown): value is object
declare function isRecord(value: unknown): value is PlainObject
declare function isPlainObject(value: unknown): value is PlainObject
declare function isArray(value: unknown): value is unknown[]
declare function isNonEmptyArray(value: unknown): value is unknown[]
