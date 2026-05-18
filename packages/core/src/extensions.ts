import { type GlobalLog,logRuntime } from './logger'
import { TypeGuards as velarTypeGuards } from './typeGuards'
import { mapDefined } from './utils/mapDefined'

declare global {
  var Log: GlobalLog
}

function toNullableValue<T>(value: LooseOptional<T>): Nullable<T> {
  return value ?? null
}

Object.assign(globalThis, {
  Log: logRuntime,
  TypeGuards: velarTypeGuards,
  toNullable: toNullableValue,
  mapDefined,
})

globalThis.isNull = velarTypeGuards.isNull
globalThis.isNotNull = velarTypeGuards.isNotNull
globalThis.isUndefined = velarTypeGuards.isUndefined
globalThis.isNotUndefined = velarTypeGuards.isNotUndefined
globalThis.isPresent = velarTypeGuards.isPresent
globalThis.isBoolean = velarTypeGuards.isBoolean
globalThis.isString = velarTypeGuards.isString
globalThis.isNumber = velarTypeGuards.isNumber
globalThis.isFunction = velarTypeGuards.isFunction
globalThis.isBigInt = velarTypeGuards.isBigInt
globalThis.isSymbol = velarTypeGuards.isSymbol
globalThis.isObject = velarTypeGuards.isObject
globalThis.isPlainObject = velarTypeGuards.isPlainObject
globalThis.isArray = velarTypeGuards.isArray

/**
 * JS 原型链语义化扩展（全局共享）
 *
 * 渲染进程：在 src/renderer/src/main.tsx 顶部 import '@velaros/core/extensions'
 * 主进程：  在 src/main/index.ts 顶部 import '@velaros/core/extensions'
 *
 * AI 编写业务代码时优先使用这里定义的方法，避免重复实现。
 *
 * 挂载在 `globalThis` 的还有与 **`TypeGuards`** 同实现的 **`isPresent` / `isNull` / `isNotNull` / `isUndefined` / `isNotUndefined` / `isBoolean` / `isString` / `isNumber` / `isFunction` / `isBigInt` / `isSymbol` / `isObject` / `isPlainObject` / `isArray`**（宜直调全局函数）、**`TypeGuards`** 对象本体、**`toNullable`**、**`mapDefined`**
 *（其中 `mapDefined` 的规范实现在 `packages/core/src/utils/mapDefined.ts`，`packages/core` 内请直接 import 该模块，以免未加载扩展的运行时缺少全局）。
 */

// ─── Array ───────────────────────────────────────────────────────────────────

declare global {
  interface ReadonlyArray<T> {
    /** 是否为空数组 */
    readonly isEmpty: boolean
    /** 第一个元素，不存在返回 undefined */
    readonly first?: T
    /** 最后一个元素，不存在返回 undefined */
    readonly last?: T
  }

  interface Array<T> {
    /** 是否为空数组 */
    readonly isEmpty: boolean
    /** 第一个元素，不存在返回 undefined */
    readonly first?: T
    /** 最后一个元素，不存在返回 undefined */
    readonly last?: T
    /** 去重（浅比较） */
    unique(): T[]
    /** 移除所有 falsy 值 */
    compact(): Array<NonNullable<T>>
    /** 按 key 函数分组，返回 Map */
    groupBy<K extends string | number>(key: (item: T) => K): Map<K, T[]>
    /** 数值求和，可传取值函数 */
    sum(fn?: (item: T) => number): number
    /** 按 key 函数稳定排序（返回新数组） */
    sortBy<K>(key: (item: T) => K): T[]
    /** 随机打乱顺序（返回新数组） */
    shuffle(): T[]
    /** 恢复默认值：返回空数组 `[]` */
    reset(): T[]
  }
}

Object.defineProperties(Array.prototype, {
  isEmpty: {
    get() {
      return !this.length
    },
    enumerable: false,
    configurable: true,
  },
  first: {
    get() {
      return this[0]
    },
    enumerable: false,
    configurable: true,
  },
  last: {
    get() {
      return this[this.length - 1]
    },
    enumerable: false,
    configurable: true,
  },
  unique: {
    value () {
      return [...new Set(this)]
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  compact: {
    value () {
      return this.filter(Boolean)
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  groupBy: {
    value <T, K extends string | number>(this: T[], key: (item: T) => K): Map<K, T[]> {
      return this.reduce((map: Map<K, T[]>, item: T) => {
        const k = key(item)
        const group = map.get(k) ?? []
        group.push(item)
        map.set(k, group)
        return map
      }, new Map())
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  sum: {
    value <T>(this: T[], fn?: (item: T) => number): number {
      return this.reduce((acc: number, item: T) => acc + (fn ? fn(item) : Number(item)), 0)
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  sortBy: {
    value <T, K>(this: T[], key: (item: T) => K): T[] {
      return [...this].sort((a, b) => {
        const ka = key(a)
        const kb = key(b)
        return ka < kb ? -1 : ka > kb ? 1 : 0
      })
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  shuffle: {
    value () {
      const arr = [...this]
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[arr[i], arr[j]] = [arr[j], arr[i]]
      }
      return arr
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  reset: {
    value () {
      return []
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
})

// ─── String ──────────────────────────────────────────────────────────────────

declare global {
  interface String {
    /** 是否为空字符串 */
    readonly isEmpty: boolean
    /** 是否为空或纯空白 */
    readonly isBlank: boolean
    /** 首字母大写 */
    toCapitalized(): string
    /** 超出 maxLen 时截断并加省略号 */
    truncate(maxLen: number, ellipsis?: string): string
    /** 转 camelCase */
    toCamelCase(): string
    /** 转 kebab-case */
    toKebabCase(): string
    /** 恢复默认值：返回空字符串 `''` */
    reset(): string
  }
}

Object.defineProperties(String.prototype, {
  isEmpty: {
    get() {
      return !this.length
    },
    enumerable: false,
    configurable: true,
  },
  isBlank: {
    get() {
      return !this.trim().length
    },
    enumerable: false,
    configurable: true,
  },
  toCapitalized: {
    value () {
      return this.charAt(0).toUpperCase() + this.slice(1)
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  truncate: {
    value (maxLen: number, ellipsis = '…') {
      return this.length <= maxLen ? String(this) : this.slice(0, maxLen) + ellipsis
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  toCamelCase: {
    value () {
      return this.replace(/[-_\s]+(.)/g, (_: string, c: string) => c.toUpperCase())
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  toKebabCase: {
    value () {
      return this.replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase()
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  reset: {
    value (): string {
      return ''
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
})

// ─── Number ──────────────────────────────────────────────────────────────────

declare global {
  interface Number {
    /** 将数值限制在 [min, max] 范围内 */
    clamp(min: number, max: number): number
    /** 是否在 [min, max) 范围内 */
    inRange(min: number, max: number): boolean
    /** 恢复默认值：返回 `0` */
    reset(): number
  }
}

Object.defineProperties(Number.prototype, {
  clamp: {
    value (min: number, max: number) {
      return Math.min(Math.max(Number(this), min), max)
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  inRange: {
    value (min: number, max: number) {
      const n = Number(this)
      return n >= min && n < max
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
  reset: {
    value (): number {
      return 0
    },
    enumerable: false,
    configurable: true,
    writable: true,
  },
})

export {}
