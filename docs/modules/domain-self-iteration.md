# Self Iteration

## 模块范围

- 代码目录：`src/main/domain/selfIteration/**`、`src/main/storage/selfIteration/**`
- Service：`src/main/services/selfIteration/**`
- Renderer：`src/renderer/src/features/devConsole/**`
- 专题文档：[../self-iteration-workbench.md](../self-iteration-workbench.md)
- 相关测试：`src/test/domain/selfIteration/**`、`src/test/renderer/features/devConsole/**`

## 职责

- 支撑开发模式自我迭代工作台。
- 管理 target process、target workspace、run ledger。
- 提供主机/分身、隔离 worktree、重启恢复相关 domain 能力。
- 给 dev console 暴露可操作状态。

## 不负责

- 不替代通用 execution domain。
- 不承担普通用户聊天执行。
- 不把未来规划写成已完成能力。

## 入口文件

- `SelfIterationDomainService.ts`
- `SelfIterationRunStore.ts`
- `SelfIterationTargetInspector.ts`
- `SelfIterationTargetProcessStore.ts`
- `SelfIterationTargetWorkspaceStore.ts`
- `SelfIterationService.ts`
- `SelfIterationIpcAdapter.ts`

## 主流程

```text
DevConsole renderer
  -> SelfIterationIpcAdapter
  -> SelfIterationService
  -> SelfIterationDomainService
  -> selfIteration storage stores
```

## 扩展点

- 新增 target 状态：同步 shared 类型、domain、storage、renderer dev console。
- 新增闭环步骤：同步 run ledger 和专题文档。
- 新增隔离策略：优先放 target workspace store/domain。

## 测试锚点

- `src/test/domain/selfIteration/SelfIterationDomainService.test.ts`
- `src/test/storage/selfIteration/SelfIterationTargetWorkspaceStore.test.ts`
- `src/test/renderer/features/devConsole/**`

## 常见风险

- 把开发模式能力泄漏到普通产品路径。
- 重启恢复状态与 target process 实际状态不一致。
- renderer 展示状态和 domain ledger 字段不同步。

## 文档同步触发点

修改自我迭代闭环、target 进程、隔离 worktree、run ledger、重启恢复或 dev console 行为时，同步本文档和 [../self-iteration-workbench.md](../self-iteration-workbench.md)。

