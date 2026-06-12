import { logRuntime } from './logger/manager.js'
import type { GlobalLog } from './logger/types.js'
import { mapDefined } from './utils/mapDefined.js'
import { optionalWhen, optionalWhenLazy } from './utils/optionalWhen.js'
import { AppError as CoreAppError } from './error.js'
import { TypeGuards as velarTypeGuards } from './typeGuards.js'

declare global {
  var AppError: GlobalAppErrorConstructor
  var Log: GlobalLog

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

  interface Number {
    /** 将数值限制在 [min, max] 范围内 */
    clamp(min: number, max: number): number
    /** 是否在 [min, max) 范围内 */
    inRange(min: number, max: number): boolean
    /** 恢复默认值：返回 `0` */
    reset(): number
  }

  interface JSON {
    /** 按默认两空格格式化 JSON。 */
    stringifyPretty(
      value: any,
      replacer?: JsonStringifyReplacer,
      space?: string | number,
    ): string
  }
}

const VelarosExtensionsInstalled = Symbol.for('velaros.extensions.installed')

type VelarosExtensionsGlobal = typeof globalThis & {
  [VelarosExtensionsInstalled]?: true
}

/**
 * JS 原型链语义化扩展（全局共享）
 *
 * **加载顺序**：先安装 Array / String / Number 原型扩展，再向 `globalThis` 挂载 `Log`、`toNullable`、`toOptional`、`optionalWhen`、`mapDefined`
 * 与各 type-guard 函数。避免装配阶段里 `Log`（或后续依赖链）用到 `.isEmpty` / `.isBlank` 等时尚未就绪。
 *
 * **`TypeGuards` 命名空间对象不挂 `globalThis`**：需要整包当值传递时请
 * `import { TypeGuards } from '@velaros/core'`（包内可用相对路径）。
 *
 * 渲染进程：`src/renderer/src/main.tsx` 顶部 `import '@velaros/core/extensions'`。
 * 主进程： `src/main/index.ts` 经 `@shared/extensions` 等价加载。
 *
 * `globalThis` 上的 type 守卫与 **`TypeGuards` 各方法同实现**（宜直调 **`isPresent` / `isString` / `isRecord`** 等全局函数）。
 * `mapDefined` 的规范实现在 **`utils/mapDefined`**；`packages/core` 内业务可直 import 该模块，以免未加载本文件的运行时缺少全局。
 */

const velarosGlobal = globalThis as VelarosExtensionsGlobal

function toNullableValue<T>(value: LooseOptional<T>): Nullable<T> {
  return value ?? null
}

function toOptionalValue<T>(value: LooseOptional<T>): T | undefined {
  return value ?? undefined
}

function installVelarosGlobalHelpers(): void {
  Object.assign(globalThis, {
    AppError: CoreAppError,
    Log: logRuntime,
    toNullable: toNullableValue,
    toOptional: toOptionalValue,
    optionalWhen,
    optionalWhenLazy,
    mapDefined,
  })

  globalThis.isNull = velarTypeGuards.isNull
  globalThis.isNotNull = velarTypeGuards.isNotNull
  globalThis.isUndefined = velarTypeGuards.isUndefined
  globalThis.isNotUndefined = velarTypeGuards.isNotUndefined
  globalThis.isPresent = velarTypeGuards.isPresent
  globalThis.isBoolean = velarTypeGuards.isBoolean
  globalThis.isTrue = velarTypeGuards.isTrue
  globalThis.isFalse = velarTypeGuards.isFalse
  globalThis.isString = velarTypeGuards.isString
  globalThis.isNonBlankString = velarTypeGuards.isNonBlankString
  globalThis.trimmedStringOrEmpty = velarTypeGuards.trimmedStringOrEmpty
  globalThis.isNumber = velarTypeGuards.isNumber
  globalThis.isPositiveNumber = velarTypeGuards.isPositiveNumber
  globalThis.numberOrNull = velarTypeGuards.numberOrNull
  globalThis.isFiniteNumber = velarTypeGuards.isFiniteNumber
  globalThis.isFunction = velarTypeGuards.isFunction
  globalThis.isBigInt = velarTypeGuards.isBigInt
  globalThis.isSymbol = velarTypeGuards.isSymbol
  globalThis.isObject = velarTypeGuards.isObject
  globalThis.isRecord = velarTypeGuards.isRecord
  globalThis.isPlainObject = velarTypeGuards.isPlainObject
  globalThis.isArray = velarTypeGuards.isArray
  globalThis.isNonEmptyArray = velarTypeGuards.isNonEmptyArray
}

if (!velarosGlobal[VelarosExtensionsInstalled]) {
  // ─── Array ───────────────────────────────────────────────────────────────────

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
      value() {
        return [...new Set(this)]
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    compact: {
      value() {
        return this.filter(Boolean)
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    groupBy: {
      value<T, K extends string | number>(this: T[], key: (item: T) => K): Map<K, T[]> {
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
      value<T>(this: T[], fn?: (item: T) => number): number {
        return this.reduce((acc: number, item: T) => acc + (fn ? fn(item) : Number(item)), 0)
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    sortBy: {
      value<T, K>(this: T[], key: (item: T) => K): T[] {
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
      value() {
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
      value() {
        return []
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
  })

  // ─── String ──────────────────────────────────────────────────────────────────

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
      value() {
        return this.charAt(0).toUpperCase() + this.slice(1)
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    truncate: {
      value(maxLen: number, ellipsis = '…') {
        return this.length <= maxLen ? String(this) : this.slice(0, maxLen) + ellipsis
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    toCamelCase: {
      value() {
        return this.replace(/[-_\s]+(.)/g, (_: string, c: string) => c.toUpperCase())
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    toKebabCase: {
      value() {
        return this.replace(/([a-z])([A-Z])/g, '$1-$2')
          .replace(/[\s_]+/g, '-')
          .toLowerCase()
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    reset: {
      value(): string {
        return ''
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
  })

  // ─── Number ──────────────────────────────────────────────────────────────────

  Object.defineProperties(Number.prototype, {
    clamp: {
      value(min: number, max: number) {
        return Math.min(Math.max(Number(this), min), max)
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    inRange: {
      value(min: number, max: number) {
        const n = Number(this)
        return n >= min && n < max
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
    reset: {
      value(): number {
        return 0
      },
      enumerable: false,
      configurable: true,
      writable: true,
    },
  })

  // ─── JSON ───────────────────────────────────────────────────────────────────

  Object.defineProperty(JSON, 'stringifyPretty', {
    value(
      value: any,
      replacer?: JsonStringifyReplacer,
      space: string | number = 2
    ): string {
      return JSON.stringify(value, replacer as any, space)
    },
    enumerable: false,
    configurable: true,
    writable: true,
  })

  Object.defineProperty(globalThis, VelarosExtensionsInstalled, {
    value: true,
    enumerable: false,
    configurable: false,
  })
}

installVelarosGlobalHelpers()

export {}
