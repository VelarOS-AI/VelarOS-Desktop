# VelarOS Desktop 通用规则

> 本文件只放硬性约束。  
> 服务层专属规则见 [service-rules.md](./service-rules.md)，渲染层专属规则见 [renderer-rules.md](./renderer-rules.md)，架构说明见 [engineering.md](./engineering.md)。

## 必须遵守的工作方式

- 修改前必须先读目标文件，不凭印象改
- 默认做最小必要改动；只有与当前任务直接相关的局部重构才允许顺手处理
- 风险明显、后果不对称或存在多条影响较大的实现路径时先确认；其余情况做合理假设并在结果中说明
- 对非用户明确要求的删除、重命名、覆盖操作，先说明再执行
- 遇到已解决的非直觉问题，补记到 [gotchas.md](./gotchas.md)

## 通用代码规则

- 所有函数必须写返回类型
- AI 写代码时必须同时检查是否需要补代码注释：非显而易见的业务规则、权限判断、状态迁移、平台差异、临时桥接和安全边界要写简短解释；自解释代码不要写复述实现的噪音注释
- React hooks 不使用 `React.useXxx` 形式，统一直接导入后调用
- 业务日志默认使用 `Log.tag(...)`（`Log` 是 `@velaros-ai/core` 的**具名导出，需 import**；只有纯类型别名 `Nullable` / `LooseOptional` 是 ambient 全局）
- 日志扩展统一走 transport，不在业务代码里手写文件落盘或远端上报
- 新增或修改第三方导入前，先确认符号未标记 `@deprecated`
- 遇到实现明显复杂、脆弱或属于通用基础能力时，优先评估成熟库，不重复手写长期维护成本高的底层实现
- 不保留“过渡兼容”的废弃别名，重构时直接改调用方
- 禁止在业务代码里散落魔法字符串和魔法数字
- 在布尔上下文中优先直接表达真假，不写多余比较，例如避免 `length > 0`、`=== true`、`=== false`
- 显式类型转换全项目只保留一种写法：前端/UI 用 `!!value` 和 `+value`，后端/runtime 用 `Boolean(value)` 和 `Number(value)`；禁止 `new Boolean/Number/String`
- 缺席类型不要手写 `T | null`、`T | undefined` 或 `T | null | undefined`，对外契约用 `LooseOptional<T>`，可省略字段用 `?`
- `catch` 不允许静默吞错；真实错误按层级上报，无需打断流程的 fallback 也必须用 `Log.tag(...).debug/warn` 说明

## 本地自测文件

- **本仓不设单测层**（`tests/` 已整体退役，见 [code-standard.md](./code-standard.md) §6.1）：质量门只有两层——
  构建期 `bun run check` 链 + agent-lab 真机跑分（`bun run agent-lab`，见 [agent-lab.md](./agent-lab.md)）。需要长期防回归的规则**做成 check 链检查或
  agent-lab 连续旅程**，不要新建测试目录。
- 临时探索脚本写进 `scratchpad/`（共享白名单内，不进产品目录、不提交）。

## 命名与文件名

- 类型、类、组件名使用 `PascalCase`
- 函数、变量、实例使用 `camelCase`
- 常量使用 `UPPER_SNAKE_CASE`
- 布尔语义统一使用 `is` / `has` / `can` 前缀
- 事件回调统一使用 `on` 前缀
- `docs/**` 文件名统一小写

## 原语与脚本规则

- **原型扩展机制已处决**：`apps/desktop/src/shared/extensions.ts` 与 `@velaros-ai/core/extensions`
  **已不存在**（全局原型污染入口按 [kernel-contract.md](./kernel-contract.md) §11 处决清单拔除）。
- 运行时原语（`AppError` / `Log` / `guard` / `toNullable` / `toOptional` / `isPresent` / `isString` …）
  一律**具名 import** 自 `@velaros-ai/core`（或其 `/error`、`/logger` 等子路径）。
- **只有纯类型别名是 ambient 全局**：`Nullable<T>` / `LooseOptional<T>` / `Nullish` / `PlainObject`
  （`types/velaros-globals.d.ts`），零 import 直接用。
- 独立脚本（`scripts/**`）不接入任何 VelarOS 原语或 `globalThis` helper，优先原生 JS 写法
  （门：`check:scripts`）。

## Git 规则

- 提交格式：`type(scope): subject`
- `type` 只使用：`feat`、`fix`、`refactor`、`style`、`chore`、`docs`
- 若用户没有明确要求英文提交信息，则默认中文
- 单次提交只做一件事，不混合 `feat` 和 `refactor`
- 禁止提交调试日志、硬编码密钥和无关改动

## AI 行为约束

- 禁止主动写入记忆，除非用户明确要求
- 修改范围以当前任务为边界，不扩散到不相关文件
- 输出中要说明无法完成、未验证或存在风险的部分
- 接手任务先读 [harness/readme.md](./harness/readme.md)，再按 [modules/readme.md](./modules/readme.md) 定位对应模块文档
- 改完代码后优先跑 `bun run scripts:run check:architecture:fix` 清理确定性架构/样式问题，再进入 `check:architecture`、`bun run typecheck` 或更具体的模块验证
- 修改代码导致模块职责、入口、主流程、协议、状态或扩展点变化时，必须同步对应文档
- 新增代码注释如果描述的是长期规则、限制、坑、平台差异或后续删除路径，必须同步到对应文档；注释只解释局部实现细节时不需要额外写文档
- 上下文不足或中途接手时，按 [harness/ai-change-protocol.md](./harness/ai-change-protocol.md) 重新恢复上下文，不从最近文件盲目继续

## 规则分流

- 修改 `apps/desktop/src/main/**`、`apps/desktop/src/preload/**`、IPC、共享协议或后端运行时前，继续阅读 [service-rules.md](./service-rules.md)
- 修改 `apps/desktop/src/renderer/**` 前，继续阅读 [renderer-rules.md](./renderer-rules.md)
- 修改某个长期模块前，继续阅读对应的 `docs/modules/*.md`
- 不确定文档更新位置时，阅读 [harness/documentation-sync.md](./harness/documentation-sync.md)
