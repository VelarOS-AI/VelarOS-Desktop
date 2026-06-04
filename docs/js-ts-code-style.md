# JS/TS Code Style Guardrails

这份规则解决一个问题：同一类逻辑不要被模型写出十几种花样。代码可以有业务差异，但表达方式要稳定、可读、可检查。

## 强制检查

- `bun run lint`：ESLint，`--max-warnings=0`，警告也会失败。
- `bun run scripts:run lint:fix`：自动修复 import 顺序、未使用 import、部分简化写法。
- `bun run scripts:run check:architecture`：架构检查，包含本项目额外的 JS/TS 风格 guardrails。
- `bun run check`：完整入口，已经串入 lint、架构检查、typecheck 和测试。

## 缺席值语义

内部代码优先保持原始缺席语义，不要在普通业务逻辑里把 `null`、`undefined` 来回倒。

- 禁止 `value ?? undefined`。如果字段本来可缺席，直接传 `value`；对象里的单个可选字段用 `field: toOptional(value)`。
- 禁止 `value === null ? undefined : value`、`value === undefined ? null : value` 这类内联转换。
- 只在明确边界做转换：IPC/存储/外部 API/schema/adapter/normalizer/mapper。
- 边界转换应集中在命名清楚的 helper 或 mapper 中，不要散在组件和服务流程里。

推荐：

```ts
const payload = {
  id,
  ...(description ? { description } : {}),
}
```

不推荐：

```ts
const payload = {
  id,
  description: description ?? undefined,
}
```

## 数据重组

同名字段从同一个来源搬运时，优先使用 spread，再写真正变化的字段。

推荐：

```ts
const next = {
  ...row,
  updatedAt: formatDate(row.updatedAt),
}
```

不推荐：

```ts
const next = {
  id: row.id,
  title: row.title,
  status: row.status,
  updatedAt: formatDate(row.updatedAt),
}
```

如果这是跨边界 DTO 映射，可以放进 `mapper`、`normalizer`、`adapter`、`repository` 或 `schema` 文件；这些文件允许显式列字段，因为边界契约需要可审计。

## TypeScript 边界

- 业务代码优先写具体类型，避免把 `unknown` 推给调用方。
- `unknown` 适合入口校验前的外部输入；校验后必须收窄。
- `any` 只允许用于动态运行时边界，例如第三方事件回调、工具注册表、AST/patch 元数据、测试 mock。用时范围要小。
- 不要写双重断言；确实只能在运行时边界承接动态值时，直接用小范围 `any`，并尽量靠近来源。
- 不要用类型断言压掉业务模型缺口；先补类型、schema 或 context 返回类型。

## 断言与内部不变量

缺席值不要一律 fallback。先判断它来自哪里：

- 外部输入、IPC、JSON、env、fs、第三方返回：先用 schema / `requireXxx` / `AppError('VALIDATION', ...)` 校验。
- 内部执行链路已经保证存在的值：优先用局部 `!` 表达不变量；缺失说明链路损坏，必须 fail-fast。
- TypeScript 推导不到、但同一作用域上方已经证明存在：直接用 `!`，不要为了避开 `!` 写一串 `if (!value) return`。
- 跨函数、跨异步、跨模块且需要携带上下文的不变量：用 `assertPresent`、`required` 或 `assertInvariant`，让失败点带上明确错误信息。
- 真实可选功能、用户可取消流程、UI 空态、兼容旧数据：才使用 `?.`、`??`、`return null` 或降级 UI。

推荐：

```ts
await ctx.browser!.captureScreenshot(options)
```

不推荐：

```ts
if (!ctx.browser) return null
await ctx.browser.captureScreenshot(options)
```

也不推荐为了回避 `!` 写这种啰嗦分支：

```ts
if (!ctx.browser) {
  throw new AppError('ASSERTION', 'Browser runtime missing.')
}
await ctx.browser.captureScreenshot(options)
```

## 表达方式

- import 由 `simple-import-sort` 统一排序，类型 import 使用 `import type`。
- 未使用 import/变量会失败；刻意忽略的参数用 `_` 前缀。
- Promise 必须 `await`、`return` 或 `void`，不能悬空。
- 单语句 guard return 不包大括号：写 `if (done) return` / `if (!item) return null`，不要写 `if (done) { return }`。
- 对象字段用 shorthand，数组类型用 `T[]`，对象复制用 spread。
- 不新增无说明的 `eslint-disable`；确实需要时写清楚原因。

## 显式转换

- 前端和 UI 包统一用符号转换：布尔值写 `!!value`，数字写 `+value`。
- 后端、runtime 和非 UI 包统一用函数转换：布尔值写 `Boolean(value)`，数字写 `Number(value)`。
- 不把 `Boolean` 当作 `filter(Boolean)` / `findLast(Boolean)` 这类 callback 使用，改成 `(value) => !!value`。
- 禁止 `new Boolean(...)`、`new Number(...)`、`new String(...)`。
- `LooseOptional<T>` 是缺席类型包装器；新增对外契约不要手写 `T | null` 或 `T | undefined`。

## 错误处理

- 业务代码不直接 `new Error(...)`；使用 `AppError` 或当前层的领域错误包装器。renderer 使用全局 `RendererError`，不从文件里导入。
- `catch` 必须处理错误：重新抛出、返回显式错误结果、展示用户消息，或通过 `Log.tag(...).debug/warn/error` 记录 fallback 原因。
- renderer 真实用户可感知错误必须进入 UI 提示；无需打断用户流程的 fallback 只记录日志。
