/**
 * Desktop 全仓共用的全局 TypeScript **类型别名**（单一数据源）。
 *
 * - 主进程、预加载、渲染进程、测试与 `packages/ipc` 都只引用这一份；`packages/ipc/src/velaros-globals.d.ts`
 *   仅三斜杠引用本文件。
 *
 * 仅保留**纯类型别名**（编译期，无运行时）。原先挂在此处的运行时全局函数 / 变量（`AppError`、
 * `isString` 等守卫、`toNullable` / `optionalWhen` / `mapDefined`）与原型扩展（`JSON.stringifyPretty`）
 * 已改为 `@velaros-ai/velaros/core` 具名导出，调用点显式 `import`，不再污染宿主全局。
 *
 * 全局空占位：`undefined` 与 `null`。
 * 新代码优先用 `undefined`；仅在 JSON／IPC、DOM/React ref、序列化必须用 `null` 时写 `null`。
 */
type Nullish = undefined | null
type Nullable<T> = T | null
type PlainObject = Record<string, unknown>
type JsonStringifyReplacerValue =
  ((this: any, key: string, value: any) => any) | Array<string | number>
type JsonStringifyReplacer = Nullable<JsonStringifyReplacerValue>

type LooseOptional<T> = T | Nullish
