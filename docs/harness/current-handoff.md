# 当前交接快照

> 用于上下文耗尽或切换新窗口后的接续。
> 新窗口接手时，先读本文，再读 [readme.md](./readme.md)、[ai-change-protocol.md](./ai-change-protocol.md)、[documentation-sync.md](./documentation-sync.md) 和 [../modules/readme.md](../modules/readme.md)。

## 当前目标

准备进入前后端并行瘦身与架构升级。

主线不是重写架构，而是在保留现有分层的前提下：

- 收口 IPC / Service 边界。
- 拆胖工具和胖 helper。
- 减少冗余适配和转换。
- 建立 renderer 组件库、视觉域和 token 分层。
- 让主窗口与编辑器窗口可以保持两套清晰风格而互不污染。
- 让人和 AI 都能按模块文档恢复上下文。
- 限制 AI 机械新增测试文件。

## 已完成准备

- 建立 AI change harness：`docs/harness/**`。
- 建立模块文档索引和模块说明：`docs/modules/**`。
- 建立后端重构计划：`docs/refactor/backend-refactor-plan.md`。
- 建立前端重构计划：`docs/refactor/frontend-refactor-plan.md`。
- 建立前后端并行线程契约：`docs/refactor/refactor-thread-contract.md`。
- 重写文档总索引：`docs/readme.md`。
- 更新硬规则：`docs/rules.md`、`docs/service-rules.md`、`docs/renderer-rules.md`、`docs/engineering.md`。
- 更新主路径地图：`docs/architecture-map.md`。
- 升级 `scripts/checkArchitecture.mjs`：
  - 分层导入边界。
  - IPC handler 边界。
  - Service `registerHandlers()` 新增限制。
  - renderer style 检查。
  - docs 链接和模块索引检查。
- 清理测试文件：
  - 测试文件数从约 `133` 降到 `113`。
  - 测试代码量降到约 `18847` 行。
  - 删除了一批低价值、碎片化的 workbench renderer 小测试。
- 写入测试新增规则：
  - 测试新增采用风险驱动。
  - 不再默认每次改动都新增测试文件。
  - 优先扩展相邻已有测试。

## 已验证

最近通过的验证：

```text
bun run check:architecture
bun run typecheck
bun test src/test/renderer/features/workbench src/test/main/services/workbench
```

没有跑完整 `bun test`。后续正式重构前如需完整基线，可以跑一次全量测试，但不建议每轮都跑。

## 工作区注意

当前工作区有大量未提交改动，包含用户/前序工作留下的代码、文档、测试和新模块。

新窗口接手时必须先运行：

```text
git status --short
```

并遵守：

- 不要回滚已有改动。
- 不要用 `git reset --hard` 或 `git checkout --`。
- 不要把准备工作和业务重构混成一个无边界改动。
- 只修改当前任务需要的文件。

## 建议切片

后续最好把当前改动切成几组理解：

1. 文档与 harness：
   - `docs/harness/**`
   - `docs/modules/**`
   - `docs/refactor/**`
   - `docs/readme.md`
   - `docs/rules.md`
   - `docs/service-rules.md`
   - `docs/renderer-rules.md`
   - `docs/engineering.md`
   - `docs/architecture-map.md`

2. 架构护栏：
   - `scripts/checkArchitecture.mjs`

3. 测试清理：
   - 删除的 low-value workbench renderer 测试。
   - 保留的 workbench 核心测试。

4. 其他产品/代码改动：
   - workbench、runtime target、memory、self-iteration、renderer 等大量未提交代码。
   - 这些不是本交接文件创建的核心准备工作，接手时要单独读上下文。

## 并行线程约定

后续前端和后端可以同时推进，但必须遵守 [../refactor/refactor-thread-contract.md](../refactor/refactor-thread-contract.md)：

- 前端线程优先处理 renderer 组件库、视觉域、token、feature state 和页面结构。
- 后端线程优先处理 IPC adapter、Service、Domain、Storage、Tools、Agent runtime 的瘦身。
- `src/shared/**`、`src/preload/**`、IPC channel 和 stream event 语义是共享合同，不能由任一线程静默修改。
- 需要改合同时单独切 shared-contract 改动，并同步 IPC/shared 文档。

## 下一步推荐

正式后端重构第一刀建议：

```text
SystemService / SystemIpcAdapter IPC 边界收口
```

原因：

- 架构收益高。
- 风险比直接拆 agent/tool 低。
- 当前 `SystemIpcAdapter` 仍桥接到 `SystemService.registerHandlers()`，是明确历史例外。
- `checkArchitecture` 已经把它标成允许但不应继续扩大的历史包袱。

推荐阅读顺序：

1. `docs/readme.md`
2. `docs/harness/ai-change-protocol.md`
3. `docs/modules/ipc.md`
4. `docs/modules/services.md`
5. `docs/modules/domain-system.md`
6. `docs/refactor/backend-refactor-plan.md`
7. `src/main/ipc/SystemIpcAdapter.ts`
8. `src/main/services/system/SystemService.ts`
9. `src/main/ipc/WorkbenchIpcAdapter.ts` 作为 adapter 迁移参考

正式前端重构第一刀建议：

```text
新增 dev-only 组件库页面和 registry，只接入基础 UI 组件与 fixtures
```

原因：

- 风险低，不需要改 shared/preload/IPC 合同。
- 能快速解决组件黑盒感。
- 为后续业务组件抽取、token 收口和主窗口/编辑器视觉域隔离提供可视化验收入口。

推荐阅读顺序：

1. `docs/readme.md`
2. `docs/renderer-rules.md`
3. `docs/modules/renderer.md`
4. `docs/refactor/frontend-refactor-plan.md`
5. `docs/refactor/refactor-thread-contract.md`
6. `src/renderer/src/components/ui/index.ts`
7. `src/renderer/src/styles/ui/**`
8. `src/renderer/src/index.css`
9. `src/renderer/src/features/workbench/WorkbenchPage.tsx`
10. `src/renderer/src/styles/WorkbenchPage.module.css`

## 新窗口可直接发送的接续提示

```text
请先阅读 docs/harness/current-handoff.md，并按里面的接续说明继续。
不要回滚现有未提交改动。
当前主线是前后端并行瘦身与架构升级；后端第一步优先考虑 SystemService / SystemIpcAdapter 的 IPC 边界收口，前端第一步优先考虑 dev-only 组件库页面和 registry。
开始前先运行 git status --short、bun run check:architecture，确认当前状态。
```
