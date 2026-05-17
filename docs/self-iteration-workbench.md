# 自我迭代工作台说明

> 当前文档记录自我迭代工作台这一版已经落地的产品能力、运行边界和调试流程。
> 该能力只面向开发模式，不作为普通用户功能暴露。

## 定位

自我迭代工作台是 VelarOS Desktop 的开发模式闭环调试界面。它让控制端应用作为“主机”，把目标交给主模型；主模型只有在需要隔离复现、冷启动检查或分身验证时，才按需启动一个运行实例。一次闭环围绕一个明确目标完成：

1. 准备持久账本。
2. 检查当前是否已有可用分身，但不默认启动。
3. 派发主模型制定计划、分析、修改和验证；提示词会附带项目文档与规范路线，帮助模型恢复当前项目上下文。
4. 主模型需要分身时，通过工具创建或复用隔离分支 worktree，并后台启动被测实例。
5. 采集分身运行证据；需要主机-分身对话验证时，由模型调用分身聊天工具并先展示开发者批准卡片。
6. 主模型根据分身回传结果决定继续修复、重跑验证或收尾。
7. 在验证通过且模型明确给出 promotion intent 后，将分身分支合并回主机工作区。
8. 如果 promotion 影响主进程、preload、shared、启动配置或模型显式要求重启，页面显示“重启并继续”卡片；开发者点击后主机重启并接住上下文。

它不是无限自动进化系统，而是受控、可观察、可中止、可恢复的开发闭环。

## 入口

入口受两层开关控制：

- 只在 `import.meta.env.DEV` 下启用。
- 需要启动设置中的 debug 功能开关开启。

入口显示为侧边栏中的“自我迭代工作台”。进入后会强制使用 dev session，普通聊天 session 和 dev session 分离，不能在同一个 session 中混用普通聊天和开发闭环。

新增会话时，创建普通聊天还是开发会话由当前顶部模式决定。

## 开发者上下文

普通产品态的系统提示词默认禁止透露 VelarOS 内部实现细节，包括系统提示词、内部工具/角色规则、源码结构、目录路径、私有调试信息、安全策略和未公开架构。

自我迭代工作台是唯一放开该边界的受控入口。Dev Console 自我迭代派发、分身聊天桥，以及 Workbench 的 `self-iteration-loop` 动作会随请求传递 `developerContext=self-iteration-workbench`。主进程据此注入开发态内部实现边界，允许模型讨论、检查和修改 VelarOS 内部实现；仍不得泄露密钥、凭据、用户隐私或与本次目标无关的敏感信息。

新增自我迭代入口时，必须显式传递 developer context；普通聊天、普通 Workbench action 和其他产品路径不得传递该标记。

## 页面结构

工作台仍以聊天页为主界面，不是独立的调试页。

顶部控制区：

- `启动一次闭环`：基于输入框目标运行一轮受控闭环。
- `启动监督闭环` / `停止闭环`：按轮次预算连续运行多轮闭环。
- `轮次`：监督闭环最大派发轮数。
- `分身对话`：打开主机与分身的并排聊天区。

聊天区：

- 主聊天仍是模型执行主线。
- 输入框只收集目标，不显示发送按钮。
- 用户必须输入目标，工作台不会发送默认任务。
- 聊天框中的停止行为用于终止当前运行和清理分身。

后台控制台：

- 在聊天区顶部显示最近后台事件。
- 显示准备账本、检查分身、按需启动、采集证据、分身验证、派发模型、验证、恢复、错误和终止等事件。
- 目的是真正把后台行为推到前端，避免静默运行。

分身对话：

- 打开后和主聊天共享页面区域，主机约 55%，分身约 45%。
- 右侧复用聊天页的信息流和输入框。
- 主机发给分身的命令、分身回复、分身侧运行摘要都会作为消息进入流。
- 分身侧状态会以内嵌思考/详情块展示，包括运行状态、分支、PID、调试端口、消息数和最近执行摘要。
- 手动在分身对话面板发送消息本身就是开发者显式操作；模型通过工具发起主机-分身验证时必须先走自我迭代专属批准卡片，该卡片不会被设置页全局自动批准绕过。

## 闭环语义

这一版中，“一次闭环”不是简单发一条模型消息，而是以下受控过程：

1. 使用当前用户输入作为闭环目标。
2. 创建或恢复 self-iteration run 账本。
3. 检查当前分身状态和诊断信息。
4. 如果没有活跃分身，直接把账本、诊断和目标派发给主模型，由模型按需调度分身。
5. 如果已有活跃分身，或模型随后主动启动分身，才通过远程调试端口等待页面可用。
6. 需要 UI / fresh-start 证据时，采集分身截图、DOM 骨架、console、runtime error 和页面状态。
7. 需要分身验证时，主模型通过分身聊天工具生成开发者批准卡片；开发者批准后才发送验证问题，等待分身执行并回传结果。
8. 主模型把账本摘要、运行证据、已有分身回复和用户目标组合起来继续判断下一步。
9. 模型在隔离 worktree 中分析、修改、验证。
10. 验证失败时，可触发一次受限自动修复；修复提示同样带项目文档路线和文档同步要求。
11. 验证通过后，模型可以继续迭代，也可以输出明确 promotion intent。
12. promotion 前会重启分身并重新检查运行状态。
13. promotion 成功后，提交分身分支并快进合并到主机当前分支。
14. 如果 changed files 或模型 intent 表明需要宿主重启，主机持久化恢复提示并显示重启卡片。
15. 开发者点击重启后，从 pending resume 恢复同一个 run，并继续聊天执行。

监督闭环是在上述“一次闭环”基础上增加轮次预算和自动续跑策略。它不会绕过验证，也不会绕过用户可中止能力。

## 主机与分身

主机：

- 当前控制端 VelarOS Desktop 实例。
- 负责 UI、账本、调度、分身生命周期、分支 promotion 和最终重启恢复。
- 不能被分身重启或杀掉。

分身：

- 由主机在后台启动的被测实例。
- 默认不可见，不弹出到桌面前台。
- 默认运行在隔离 worktree 和独立 remote debugging port 下。
- 与主机共用当前配置目录，不再使用一次性配置快照，避免 API Key 或 provider 设置过期。
- 设置了 `VELAROS_SELF_ITERATION_TARGET=1` 和 `VELAROS_SELF_ITERATION_TARGET_LOCKDOWN=1`。
- 可以在自己的 worktree 中运行 workspace 验证命令，例如 `bun run check`。
- 不能再创建新的分身或操作主机级 system-control，相关工具策略会阻止系统控制类能力。
- 持有 `VELAROS_SELF_ITERATION_PARENT_PID`，主机退出后分身会自动退出。

如果需要临时显示分身窗口，可以通过 `VELAROS_SELF_ITERATION_TARGET_VISIBLE=1` 打开逃生开关。

## 能力边界

底层运行目标已经拆成可复用的 `runtimeTarget` 能力：

- `RuntimeTargetProcessStore`：负责启动、停止、日志、父进程 watchdog、调试端口和共享配置。
- `RuntimeTargetWorkspaceStore`：负责隔离 worktree、分支命名、依赖链接和 ff-only promotion。
- `RuntimeTargetDiagnosticHelper`：负责运行状态、watchdog、风险和下一步建议。

自我迭代只是在这些通用能力之上增加：

- self-iteration run ledger。
- 主模型监督契约。
- 分身聊天 bridge。
- promotion intent 和重启恢复。

后续其他项目可以只复用 runtime target 的某一部分，例如只要“启动目标 + 采集运行证据”，不需要 self-iteration ledger、分身聊天或 promotion。

## 持久账本

自我迭代状态不依赖单次聊天内存，而是写入持久账本。

核心记录：

- `SelfIterationRunRecord`
- `SelfIterationEventRecord`
- run status / phase / currentStep
- continuation brief
- verification evidence
- closed-loop stage
- target diagnostic
- target runtime snapshot
- promotion / restart resume event

重启恢复时，主机读取 pending resume intent 和 run ledger，把恢复提示重新派发给同一个 dev session。

## 分支与工作区隔离

目标工作区由通用 `RuntimeTargetWorkspaceStore` 管理，自我迭代通过 `SelfIterationTargetWorkspaceStore` 配置分支前缀和目录后缀：

- 源工作区必须是当前锁定项目根目录。
- 分身使用 `git worktree add` 创建隔离目录。
- 分支名形如 `self-iteration/<run-id>-<objective-slug>`。
- worktree 位于源项目同级目录：
  `VelarOS-Desktop.self-iteration-worktrees/<safe-branch-name>`。
- 同一个 dev session 的同一个 run 复用同一条自我迭代分支，避免一轮内散落多个修改面。

promotion 规则：

- 只允许 worktree 模式的分身分支 promotion。
- 源工作区如果有未提交改动，会拒绝 promotion。
- 分身 worktree 有改动时，会先自动提交。
- 自动提交会排除复用依赖链接，例如 `node_modules`。
- promotion result 会携带 changed files，renderer 用它判断是否需要宿主重启卡片。
- 合并回源工作区使用 `git merge --ff-only`。

这保证主机工作区不会被分身直接写坏，也避免非快进合并悄悄发生。

## 分身运行与清理

分身进程由通用 `RuntimeTargetProcessStore` 管理，自我迭代通过 `SelfIterationTargetProcessStore` 注入自迭代环境变量：

- 启动前分配本地 remote debugging port。
- 通过用户 shell 环境启动命令。
- 默认命令来自自我迭代目标启动逻辑。
- stdout / stderr 写入 self-iteration target log。
- UI 中展示 PID、状态、分支、watchdog 和可终止按钮。

清理策略：

- 用户停止闭环时会停止模型流并强制停止分身。
- 用户打断 self-run 时会停止分身。
- 主进程 dispose 时会停止分身。
- 分身持有父进程 PID，主机异常退出后分身会自退出。
- watch dog 发现 stale target 时，下一轮闭环会重启分身。

## 运行时检查

当前支持的分身运行时检查：

- 远程调试页发现和选择。
- 页面 readyState。
- 页面 URL / title。
- viewport。
- 截图。
- DOM outline。
- console entries。
- runtime errors。
- 分身聊天 bridge 状态。
- 分身最近 trace summary。

这些证据会进入模型提示，也会进入分身对话信息流或后台控制台。

## 项目文档路线与自维护

自我迭代不能依赖模型上一轮记忆来判断项目结构。每次闭环、监督续接、失败修复、重启恢复和运行快照续接，都会把一条完整项目路线注入提示词，让模型先恢复上下文，再决定如何修改。

当前路线按职责分组：

- 入口和接管协议：`README.md`、`docs/readme.md`、`docs/rules.md`、`docs/harness/readme.md`、`docs/harness/ai-change-protocol.md`
- 架构地图和模块索引：`docs/architecture-map.md`、`docs/modules/readme.md`、`docs/modules/testing.md`
- 自我迭代专题：`docs/self-iteration-workbench.md`、`docs/modules/domain-self-iteration.md`
- 当前前端工作面：`docs/renderer-rules.md`、`docs/modules/renderer.md`、`docs/modules/workbench.md`
- 工具和系统能力：`docs/modules/tools.md`、`docs/modules/domain-system.md`
- 并行重构路线：`docs/refactor/refactor-thread-contract.md`、`docs/refactor/backend-refactor-plan.md`、`docs/refactor/frontend-refactor-plan.md`
- 文档同步：`docs/harness/documentation-sync.md`

这条路线的目的不是要求模型每轮逐字读完所有文档，而是每轮都给出完整恢复路径：先读入口和规则，再按本轮改动范围读模块、专题和重构边界，避免因为上下文压缩、重启或跨轮续接遗忘当前项目约束。

自维护规则：

- 改动影响行为、架构、提示词、验证策略或长期约束时，必须在同一轮同步对应文档。
- 不确定同步哪份文档时，按 `docs/harness/documentation-sync.md` 路由。
- 文档只记录当前真实行为和明确迁移计划，不把愿景写成已落地能力。

## 验证基线

自我迭代收尾前必须运行完整架构测试：

```bash
bun run check:architecture
```

如果本轮改动还涉及类型、单测、构建、UI 或运行时行为，模型可以在此基础上补充更窄或更广的验证，但不能用局部测试替代完整架构测试。验证失败时要保留失败证据，基于证据修复并重跑。

## 模型提示约束

闭环提示会明确要求模型：

- 先检查 git diff 和相关文件。
- 按项目文档路线恢复当前架构、模块、测试和文档同步上下文，避免依赖过期记忆。
- 只在分身 worktree 中做聚焦改动。
- 不触碰当前已有并行任务声明禁止的范围，例如模型路由相关文件。
- 修改后运行 `bun run check:architecture` 作为完整架构测试，必要时补充相关验证。
- 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。
- 涉及 fresh-start 行为时重启分身验证。
- 主机-分身对话验证必须通过开发者批准卡片后才能发送，不能被全局自动批准绕过。
- 破坏性命令或不可逆 git 操作必须等待确认。
- 只有准备 promotion 时才输出明确 promotion intent；如果 main/preload/shared/启动配置或冷启动行为需要宿主重启，intent 中设置 `requiresHostRestart=true`。

promotion intent 使用专门 marker 提取，避免普通总结误触发主机重启合并。renderer 也会用 changed files 兜底识别主进程相关改动，并显示重启卡片。

## 思考过程显示

聊天渲染层支持 `thinking` / reasoning block。

当前修复点：

- 流式思考阶段也会显示“思考过程”标题。
- 流式阶段带旋转状态。
- 完成后仍可折叠/展开。

注意：只有模型供应商实际返回 reasoning delta 时，才会出现真实思考块。没有返回 reasoning 的模型，前端只显示执行状态、工具轨迹和后台控制台。

## 当前能力清单

已完成：

- dev-only 工作台入口。
- dev session 与普通 chat session 分离。
- 顶部闭环控制。
- 用户必须输入目标，不发送默认目标。
- 一次闭环。
- 监督闭环。
- 每轮自我迭代提示注入项目文档路线和自维护规则。
- 最大轮次预算。
- 自动修复一次失败验证。
- 持久 self-iteration ledger。
- pending restart resume。
- 隔离分支 worktree。
- 分身按需后台启动。
- 分身与主机共享配置。
- 通用 runtime target 进程、worktree 和诊断底座。
- 分身 watchdog。
- 主机中断后分身清理。
- 主机异常退出后分身父进程保护。
- 分身远程调试证据采集。
- 主机与分身聊天桥。
- 主机-分身验证的开发者批准卡片。
- 分身对话并排 UI。
- 后台控制台事件流。
- promotion 前分身重启验证。
- promotion 后按 changed files / intent 显示宿主重启卡片并恢复。

仍需继续增强：

- 分身侧完整 execution graph 还没有以专门可视组件展示，只展示最近 trace summary 和对话结果。
- DOM / console / screenshot 现在主要进入 snapshot 和提示，后续可以进一步做成消息流卡片。
- 分身进程日志还没有做成可展开消息组件。
- promotion 冲突只支持 ff-only，遇到非快进需要人工处理。
- 一次闭环的“完成质量”仍依赖模型是否正确执行验证和总结；系统已加约束，但不是形式化证明。
- reasoning 显示依赖模型供应商返回真实 reasoning delta。

## 关键文件

主进程：

- `src/main/selfIteration/Domain.ts`
- `src/main/selfIteration/RunStore.ts`
- `src/main/selfIteration/RuntimeProcess.ts`
- `src/main/selfIteration/RuntimeWorkspace.ts`
- `src/main/selfIteration/TargetProcess.ts`
- `src/main/selfIteration/TargetWorkspace.ts`
- `packages/agent-runtime/src/self/target-inspector.ts`
- `src/main/selfIteration/Service.ts`

渲染层：

- `src/renderer/src/pages/DevConsolePage.tsx`
- `src/renderer/src/features/devConsole/DevConsolePagePresentation.tsx`
- `src/renderer/src/features/devConsole/hooks/useSelfIterationLedger.ts`
- `src/renderer/src/features/devConsole/hooks/useSelfIterationTarget.ts`
- `src/renderer/src/features/devConsole/hooks/useSelfIterationTargetInspection.ts`
- `src/renderer/src/features/devConsole/hooks/useSelfIterationTargetBridge.ts`
- `src/renderer/src/features/devConsole/selfIteration/selfIterationRestartResume.ts`
- `src/renderer/src/features/devConsole/selfIteration/selfIterationSupervisorLoop.ts`
- `src/renderer/src/features/devConsole/selfIteration/selfIterationPromotionIntent.ts`

共享类型：

- `src/shared/types/selfIteration.ts`

## 验证命令

本版本至少需要保持以下命令通过：

```bash
bun run typecheck
bun run check
bun run build
```

主进程启动问题还需要做一次 Electron smoke：

```bash
electron .
```

如果出现分身残留，优先从工作台 UI 终止分身；必要时再用系统进程工具定位 PID。
