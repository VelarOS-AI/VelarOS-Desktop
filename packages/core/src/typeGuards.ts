/**
 * 集中实现常用运行时类型判断（含 null / undefined 与 **boolean / string / number / function / bigint / symbol / object / 数组**）。
 *
 * - 宿主在 `extensions.ts` 中把**同名函数**挂到 `globalThis`（如 **`isPresent` / `isNull`**）；业务代码**优先直写全局函数**，避免 `TypeGuards.xxx(...)` 的对象调用形式。
 * - **`TypeGuards` 对象仍保留**，便于把整个命名空间当值传递；与全局函数指向**同一实现**，并非拷贝。
 * - 未加载 extensions 的包内测试可 **`import { isPresent, … } from '@velaros/core/typeGuards'`**。
 * - 业务代码禁止直接写 `=== null` / `!== null` / `=== undefined` / `!== undefined`（见 arch-guard），应使用上述守卫。
 *
 * **`isPlainObject`**：`typeof value === 'object'` 且非 `null`、非数组（常用于 JSON/Record 形态）；**`isObject`**：含数组、`Date` 等一切非 null 的 object。
 */
export const TypeGuards = {
  isNull(value: unknown): value is null {
    return value === null
  },

  isNotNull<T>(value: Nullable<T>): value is T {
    return value !== null
  },

  isUndefined(value: unknown): value is undefined {
    return value === undefined
  },

  isNotUndefined<T>(value: T | undefined): value is T {
    return value !== undefined
  },

  /** 同时排除 `null` 与 `undefined`（`value != null`，宽松相等）。 */
  isPresent<T>(value: T): value is NonNullable<T> {
    return value != null
  },

  isBoolean(value: unknown): value is boolean {
    return typeof value === 'boolean'
  },

  isString(value: unknown): value is string {
    return typeof value === 'string'
  },

  isNumber(value: unknown): value is number {
    return typeof value === 'number'
  },

  isFunction(value: unknown): value is Function {
    return typeof value === 'function'
  },

  isBigInt(value: unknown): value is bigint {
    return typeof value === 'bigint'
  },

  isSymbol(value: unknown): value is symbol {
    return typeof value === 'symbol'
  },

  /** `typeof value === 'object' && value !== null`（含数组、Date 等）。 */
  isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null
  },

  /** 非 null 的 object 且非数组（字典 / JSON 对象常用）。 */
  isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  },

  isArray(value: unknown): value is unknown[] {
    return Array.isArray(value)
  },
} as const

export const isNull = TypeGuards.isNull
export const isNotNull = TypeGuards.isNotNull
export const isUndefined = TypeGuards.isUndefined
export const isNotUndefined = TypeGuards.isNotUndefined
export const isPresent = TypeGuards.isPresent
export const isBoolean = TypeGuards.isBoolean
export const isString = TypeGuards.isString
export const isNumber = TypeGuards.isNumber
export const isFunction = TypeGuards.isFunction
export const isBigInt = TypeGuards.isBigInt
export const isSymbol = TypeGuards.isSymbol
export const isObject = TypeGuards.isObject
export const isPlainObject = TypeGuards.isPlainObject
export const isArray = TypeGuards.isArray

export type VelarTypeGuards = typeof TypeGuards
