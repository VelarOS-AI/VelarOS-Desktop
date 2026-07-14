/** UI 包类型检查用：与 `@velaros/core/extensions` 原型扩展声明对齐（仅类型，无运行时）。 */
interface String {
  readonly isEmpty: boolean
  readonly isBlank: boolean
}

// eslint-disable-next-line unused-imports/no-unused-vars -- declaration merging must keep the built-in generic parameter name.
interface ReadonlyArray<T> {
  readonly isEmpty: boolean
}

// eslint-disable-next-line unused-imports/no-unused-vars -- declaration merging must keep the built-in generic parameter name.
interface Array<T> {
  readonly isEmpty: boolean
}
