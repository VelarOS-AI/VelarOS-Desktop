# Project Domain

## 模块范围

- Platform 聚合包：`../VelarOS-Platform/packages/project/**`
- Desktop 项目宿主：`apps/desktop/src/main/workspace/domain/**`
- 项目存储与 Git：`apps/desktop/src/main/workspace/storage/**`
- 聊天页项目服务：`apps/desktop/src/main/workspace/project/**`
- 代码理解适配：`apps/desktop/src/main/tools/collections/development/**`

`@velaros-ai/project` 是品牌作用域下的 Project 聚合包。公开职责按子路径拆分为
`files`、`changes`、`execution`、`agent`、`composition`、`contracts` 与 `kernel`；
`@velaros-ai/development` 是独立的代码理解职责包，由 Mod Loader 拼入 Project 空间。
Desktop 的 `workspace/` 目录是多种产品空间共用的宿主基础设施，不再代表模型工具包名称。

## 模型工具合同

Project 空间只暴露六个 canonical 工具：

- `project:read`、`project:list`、`project:search`
- `project:edit`、`project:rollback`
- `project:run`

`project:edit` 在包内完成事务准备、整份 staged transaction 校验、应用与失败丢弃；校验失败不写盘，
高风险事务缺少宿主审批端口时 fail-closed。结果直接返回 diff、changedLines 与 risk，模型不再参与
prepare/commit/validate 或独立 diff 等分阶段协议。
`development:query-code` 负责符号、关系、依赖、诊断和影响面查询；普通文本搜索仍归
`project:search`。Git 与简单 CLI 操作不复制为模型工具。

## 职责

- 解析项目 root、会话上下文和路径边界。
- 提供项目文件读取、列举、搜索、原子编辑、回滚和受治理命令执行。
- 维护 revision、transaction、文件锁与外部变更检测。
- 为 renderer、worker、Kernel RPC 和测试提供可移植合同。
- 把 Project、Development 等职责包经 Mod Loader 组合为同一 Project 空间。

## 不负责

- 不拥有系统任意路径、系统进程或桌面应用集成；这些属于 `@velaros-ai/system`。
- 不拥有浏览器会话；这些属于 `@velaros-ai/browser`。
- 不决定 Agent 角色、模型路由或提示词主干。
- 不为普通命令、Git 或领域 CLI 再造重复模型工具。

## 主流程

```text
Project Mod manifest
  -> Agent Mod Loader surface snapshot
  -> Desktop ToolRegistry
  -> ProjectToolContext
  -> ProjectKernelRegistry / project storage
  -> filesystem / git-backed transaction / governed command runner
```

同一回合使用同一份 Mod surface generation。工具名、类别和空间配方来自同一 manifest；
Desktop 不维护第二份 Project 工具白名单，也不提供旧名兼容映射。

## 验证锚点

- Platform：`bun run build`、`bun run check:capabilities-arch`、`bun run check:capabilities-schemas`
- Project：`bun run --cwd packages/project check`
- Desktop：`bun run typecheck`、`bun run scripts:run check:architecture`
