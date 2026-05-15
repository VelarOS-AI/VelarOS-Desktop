# JS/TS Code Style Guardrails

这份规则解决一个问题：同一类逻辑不要被模型写出十几种花样。代码可以有业务差异，但表达方式要稳定、可读、可检查。

## 强制检查

- `bun run lint`：ESLint，`--max-warnings=0`，警告也会失败。
- `bun run lint:fix`：自动修复 import 顺序、未使用 import、部分简化写法。
- `bun run check:architecture`：架构检查，包含本项目额外的 JS/TS 风格 guardrails。
- `bun run check`：完整入口，已经串入 lint、架构检查、typecheck 和测试。

## 缺席值语义

内部代码优先保持原始缺席语义，不要在普通业务逻辑里把 `null`、`undefined` 来回倒。

- 禁止 `value ?? undefined`。如果字段本来可缺席，直接传 `value`；如果要省略字段，用条件 spread。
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
- 不要写 `value as any as Target`；确实只能在运行时边界断言时，用 `unknown` 过渡并尽量靠近来源。
- 不要用类型断言压掉业务模型缺口；先补类型、schema 或 context 返回类型。

## 表达方式

- import 由 `simple-import-sort` 统一排序，类型 import 使用 `import type`。
- 未使用 import/变量会失败；刻意忽略的参数用 `_` 前缀。
- Promise 必须 `await`、`return` 或 `void`，不能悬空。
- 对象字段用 shorthand，数组类型用 `T[]`，对象复制用 spread。
- 不新增无说明的 `eslint-disable`；确实需要时写清楚原因。
