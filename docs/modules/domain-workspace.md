# Workspace Domain

## 模块范围

- Main workspace domain：`src/main/workspace/domain/**`
- Main workspace storage：`src/main/workspace/storage/**`
- Workbench backend：`src/main/workspace/workbench/**`
- Workspace kernel package：`packages/workspace/src/**`
- Workspace tools package：`src/main/tools/collections/workspace/**`
- 相关测试：`src/test/domain/workspace/**`、`src/test/storage/workspace/**`、`src/test/main/services/workbench/**`

## 职责

- 管理 workspace roots、session/root 上下文和 browser-site workspace。
- 提供 workspace domain façade：读写文件、patch、preview、rollback、restore、verify。
- 管理 workspace kernel 注册和 transaction preview cache。
- 通过 workspace kernel 的 revision、transaction 和 per-file lock queue 保护并发文件写入。
- 维护 agent signals：编辑器快照、文件 watcher、路径提示。
- 提供 workbench 文件树、搜索、命令、终端能力。

## 不负责

- 不决定 agent 角色或 prompt。
- 不实现 LLM 工具 schema。
- 不直接发送 renderer UI 事件。

## 入口文件

- `src/main/workspace/Runtime.ts`
- `src/main/workspace/domain/Roots.ts`
- `src/main/workspace/domain/Service.ts`
- `src/main/workspace/domain/KernelRegistry.ts`
- `src/main/workspace/domain/PreviewCache.ts`
- `src/main/workspace/domain/Verification.ts`
- `src/main/workspace/domain/signals/**`
- `src/main/workspace/storage/**`
- `src/main/workspace/workbench/Service.ts`
- `src/main/tools/collections/workspace/Collection.ts`

## 主流程

```text
workspace tool
  -> ToolContext.workspace facade
  -> WorkspaceToolContext / WorkspaceAuthorization
  -> WorkspaceDomainService
  -> WorkspaceKernelRegistry / workspace storage
  -> filesystem / git / command runner
```

## 并发写入边界

- `prepare_edit` 只生成事务和 diff，不写盘。
- `commit_edit` 是模型默认写改入口：先基于 staged overlay 校验新内容，再按风险和校验结果决定应用或返回 `needs_model_review` / `validation_failed`。
- `amend_edit` 用于给同一个 transaction 补一个或多个局部修补操作；模型检查确认时发现单点问题，不需要把整批事务打回重来。
- `apply_edit` 在 kernel 中按 changedFiles 获取文件锁；同文件写入排队，不同文件可并行。
- 发生 revision 变化时，kernel 只会重放有稳定锚点的窄操作；不安全时返回 `BASE_REVISION_MISMATCH`。
- Prettier / ESLint 属于最终整理检查，默认不在 `commit_edit` 里运行；只有显式传入 checks 时才参与事务校验或修复。
- Desktop domain 负责把 stale history、外部文件触碰和工具错误提示传给 agent；不在 domain 层接管某个 worker 的事务。

## 测试锚点

- `src/test/domain/workspace/WorkspaceDomainService.test.ts`
- `src/test/domain/workspace/WorkspaceRootService.test.ts`
- `src/test/main/domain/workspace/agentSignals/**`
- `src/test/main/services/workbench/WorkbenchService.test.ts`
