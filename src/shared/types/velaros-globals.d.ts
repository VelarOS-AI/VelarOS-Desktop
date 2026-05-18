/**
 * VelarOS 各包共用的全局 TypeScript 声明（单一数据源）。
 *
 * - 各包 `src/velaros-globals.d.ts`（于 `packages/<name>/src/`）仅三斜杠引用本文件，避免重复维护。
 * - 构建后由 `scripts/copy-velaros-globals-to-dist.mjs` 复制到各包 `dist/velaros-globals.d.ts`，随 npm `files`/`dist` 一起发布。
 *
 * 全局空占位：`undefined` 与 `null`。
 * 新代码优先用 `undefined`；仅在 JSON／IPC、DOM/React ref、序列化必须用 `null` 时写 `null`。
 */
type Nullish = undefined | null
type Nullable<T> = T | null

/** `T` 与 {@link Nullish}（等价手写 `T | undefined | null`）。 */
type LooseOptional<T> = T | Nullish

declare function toNullable<T>(value: LooseOptional<T>): Nullable<T>
declare function mapDefined<T, R>(value: T | undefined, map: (value: T) => R): R | undefined

declare function isNull(value: unknown): value is null
declare function isNotNull<T>(value: Nullable<T>): value is T
declare function isUndefined(value: unknown): value is undefined
declare function isNotUndefined<T>(value: T | undefined): value is T
declare function isPresent<T>(value: T): value is NonNullable<T>
declare function isBoolean(value: unknown): value is boolean
declare function isString(value: unknown): value is string
declare function isNumber(value: unknown): value is number
declare function isFunction(value: unknown): value is Function
declare function isBigInt(value: unknown): value is bigint
declare function isSymbol(value: unknown): value is symbol
declare function isObject(value: unknown): value is object
declare function isPlainObject(value: unknown): value is Record<string, unknown>
declare function isArray(value: unknown): value is unknown[]

declare const TypeGuards: {
  readonly isNull: (value: unknown) => value is null
  readonly isNotNull: <T>(value: Nullable<T>) => value is T
  readonly isUndefined: (value: unknown) => value is undefined
  readonly isNotUndefined: <T>(value: T | undefined) => value is T
  readonly isPresent: <T>(value: T) => value is NonNullable<T>
  readonly isBoolean: (value: unknown) => value is boolean
  readonly isString: (value: unknown) => value is string
  readonly isNumber: (value: unknown) => value is number
  readonly isFunction: (value: unknown) => value is Function
  readonly isBigInt: (value: unknown) => value is bigint
  readonly isSymbol: (value: unknown) => value is symbol
  readonly isObject: (value: unknown) => value is object
  readonly isPlainObject: (value: unknown) => value is Record<string, unknown>
  readonly isArray: (value: unknown) => value is unknown[]
}
