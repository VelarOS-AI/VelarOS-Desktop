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
- 在自我迭代提示链中注入项目文档路线、文档同步要求和完整架构测试基线，避免模型跨轮遗忘当前项目约束。
- 通过受控入口传递 `developerContext=self-iteration-workbench`，仅在自我迭代开发态放开 VelarOS 内部实现细节。
- 自我迭代 developer context 会触发 `runtime.self-iteration-workflow`，让普通聊天 prompt 也遵守当前 run、当前项目、隔离工作区、分身验证人工批准、文档同步和 promotion 收口流程。
- 让主机-分身对话验证走自我迭代专属人工批准，不能被全局自动批准绕过。
- promotion result 携带 changed files，用于 renderer 判断宿主重启卡片。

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
- `selfIterationHostRestart.ts`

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
- 修改自我迭代提示词、项目文档路线或验证基线：同步专题文档，并覆盖 Workbench action、Dev Console 闭环、监督续接、失败修复和重启恢复入口。
- 新增隔离策略：优先放 target workspace store/domain。
- 修改 promotion 或宿主重启判断：同步 `SelfIterationPromotionResult`、host restart helper、Dev Console 卡片和专题文档。

## 测试锚点

- `src/test/domain/selfIteration/SelfIterationDomainService.test.ts`
- `src/test/storage/selfIteration/SelfIterationTargetWorkspaceStore.test.ts`
- `src/test/renderer/features/devConsole/**`
- `src/test/tools/collections/SystemSelfIterationTools.test.ts`

## 常见风险

- 把开发模式能力泄漏到普通产品路径。
- 把内部实现解锁上下文泄漏到普通聊天或普通 Workbench action。
- 重启恢复状态与 target process 实际状态不一致。
- 把分身对话验证做成静默自动探测，导致模型没有显式请求、开发者没有批准。
- renderer 展示状态和 domain ledger 字段不同步。
- 提示词只依赖最近聊天上下文，导致模型跳过项目路线、文档同步或完整架构测试。

## 文档同步触发点

修改自我迭代闭环、target 进程、隔离 worktree、run ledger、重启恢复、dev console 行为、提示词路线、文档同步策略或验证基线时，同步本文档和 [../self-iteration-workbench.md](../self-iteration-workbench.md)。
