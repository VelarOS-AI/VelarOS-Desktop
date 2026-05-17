/**
 * 全局空占位：`undefined` 与 `null`。
 * 新代码优先用 `undefined`；仅在 JSON／IPC、DOM/React ref、序列化必须用 `null` 时写 `null`。
 */
type Nullish = undefined | null
type Nullable<T> = T | null

/** `T` 与 {@link Nullish}（等价手写 `T | undefined | null`）。 */
type LooseOptional<T> = T | Nullish

declare function isPresent<T>(value: T): value is NonNullable<T>
