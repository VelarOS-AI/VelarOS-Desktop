/** UI 包类型检查用：与 `@velaros/core/extensions` 原型扩展声明对齐（仅类型，无运行时）。 */
interface String {
  readonly isEmpty: boolean
  readonly isBlank: boolean
}

interface ReadonlyArray<T> {
  readonly isEmpty: boolean
}

interface Array<T> {
  readonly isEmpty: boolean
}
