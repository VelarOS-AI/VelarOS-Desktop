# 自我迭代工作台说明

> 当前文档记录自我迭代工作台这一版已经落地的产品能力、运行边界和调试流程。
> 该能力只面向开发模式，不作为普通用户功能暴露。
> 2026-05 定位校准：这块不再作为页面自驱的“自己跟自己聊天”闭环主入口；主线改为外部 AI / 人类开发者通过任务网关创建内部 AI 任务，Dev Console 作为观测台、debug 聊天页、打断和补充消息入口。
> 外部 AI 接管人类 Dev Console 操作的完整控制面见 `docs/harness/external-agent-supervisor-control-plane.md`。

## 定位

自我迭代工作台是 VelarOS Desktop 的开发模式观测和调试界面。外部 AI（例如 Codex、Cursor、Claude Code）或人类开发者是“老师 / 开发者”，VelarOS 内部 AI 是被观察、被评估、被优化的产品能力。任务创建、执行、repair 和质量评估主线应通过 `SelfIterationTaskGateway`、app-local HTTP gateway 或 main-process IPC runner 完成；Dev Console 负责展示内部 AI 的 run ledger、运行证据、外部任务 decision，并允许开发者随时打断或补充 debug 消息。

终极形态中，外部 AI supervisor 要能代替人类完成 Dev Console 中的监督动作：观察、打断、停止 target、追加消息、提供授权、切换 Solo / Team / 模型 / maxSteps、启停插件、运行质量门禁、发起 repair 和输出复盘。页面仍然保留人工接管能力，但不再是唯一控制端。

当前主线围绕一个外部任务完成：

1. 外部 AI / 开发者通过任务网关提交目标。
2. 内部 AI 在受控 runner 和必要的隔离 worktree 中执行。
3. app-local gateway 写入 task artifact、run ledger、quality evidence 和 evaluation。
4. Dev Console 读取同一份 workspace 级账本，展示内部 AI 行为、事件、证据和 decision。
5. 外部 AI 根据 observation、质量报告和事件尾部判断问题归因。
6. repair request 由外部 AI 或开发者显式触发；页面不自动续跑下一轮。
7. 修改自身代码仍保留 worktree 隔离和显式 promotion handoff 边界，禁止无监督自 promotion。

当前任务请求已经能携带执行 profile：Solo / Team、provider、model、thinkingDepth、maxSteps、timeoutMs、插件配置、会话权限和 supervisor 策略。app-local runner 已使用模型、思考深度、maxSteps、timeout、会话权限等级和已知插件开关；`agentMode=solo` 进入 Solo 执行，`agentMode=team` 进入 Team 执行；`teamProfileId=builtin` / `builtin:openrouter` 会使用内置 Team 矩阵，空值 / `system` / `current` 使用当前系统 Team 矩阵；命名 id 会读取 `.velaros/self-iteration/team-profiles/<id>.json`，`file:<path>` 会读取工作区内 Team 配置 JSON；`pluginConfigRefs` 可读取内置插件 profile 或 `.velaros/self-iteration/plugin-profiles/<id>.json` / 工作区内 `file:<path>`，并解析成这次内部 runner 的 prompt feature 快照。`task-client submit` / `repair` 可以用一次性 flags 直接覆盖这些 profile，例如 `--agent-mode team`、`--model openrouter/auto`、`--max-steps 24`、`--enable-plugin browser`、`--permission-mode full-access`；`task-tools submit_task` / `repair_task` 也支持顶层 profile overlay。以上都只作用于本次 runner，不写全局设置；append-message 和 approval 已能在内部 runner 等待输入/确认时投递到运行时并写入 run ledger；run-quality 以及 execution / permission / plugin profile 控制已能写入 run ledger；下一轮 repair 会读取最新 profile 控制事件并覆盖 repair request。profile / plugin / permission 不热替换正在运行的模型循环，事件会明确记录 `hotUpdateSupported=false`、`appliesTo=next-repair-task` 和原因，方便外部 AI 判断本轮是否需要中断后重发任务。

它不是无限自动进化系统，也不是内部 AI 自己接管自己的入口，而是外部 AI 带着内部 AI 做产品能力迭代的观测台。

## 入口

入口受两层开关控制：

- 只在 `import.meta.env.DEV` 下启用。
- 需要启动设置中的 debug 功能开关开启。

入口显示为侧边栏中的“自我迭代工作台”。进入后会强制使用 dev session，普通聊天 session 和 dev session 分离，不能在同一个 session 中混用普通聊天和内部 AI 调试观测。

新增会话时，创建普通聊天还是开发会话由当前顶部模式决定。

## 开发者上下文

普通产品态的系统提示词默认禁止透露 VelarOS 内部实现细节，包括系统提示词、内部工具/角色规则、源码结构、目录路径、私有调试信息、安全策略和未公开架构。

自我迭代工作台是唯一放开该边界的受控入口。Dev Console 自我迭代派发、外部 AI 指令账本，以及 Workbench 的 `self-iteration-loop` 动作会随请求传递 `developerContext=self-iteration-workbench`。主进程据此注入开发态内部实现边界，允许模型讨论、检查和修改 VelarOS 内部实现；仍不得泄露密钥、凭据、用户隐私或与本次目标无关的敏感信息。

新增自我迭代入口时，必须显式传递 developer context；普通聊天、普通 Workbench action 和其他产品路径不得传递该标记。

## 页面结构

工作台仍以聊天页为主界面，但定位是 debug 版本的聊天观测页，不是任务调度器。

顶部控制区：

- 外部任务观测：展示 gateway 创建的最新任务、decision、evaluation 和 repair request。
- 打断 / 停止：受控中止当前 run 或被测运行实例。
- 补充消息：开发者可以向当前内部 AI debug 会话发送消息。
- 外部指令：显示外部 AI / AI Manager 输入过的可审计指令，不再向分身发送聊天消息。

聊天区：

- 主聊天仍是模型执行主线。
- 输入框用于 debug 补充消息或把外部任务 repair request 注入当前会话。
- 外部任务的创建应由 gateway / app-local API 驱动，工作台不发送默认任务。
- 聊天框中的停止行为用于终止当前运行和清理分身。

Supervisor Lane：

- 右侧小聊天框后续定位为外部 AI supervisor lane。
- 展示外部 AI 的观察摘要、决策、控制工具调用、等待条件、失败归因和下一步计划。
- 不展示模型私有 chain-of-thought 原文，只展示可审计的决策轨迹和循环摘要。
- 外部 AI 的 supervisor turn、append、abort、approval、profile change、plugin change、quality run、promotion decision、repair 等动作都必须写入 supervisor event，并在这里实时显示。
- 人类在页面中的同类动作也写入同构事件，方便外部 AI 继续接手。

当前 `record-supervisor-turn`、`record-supervisor-evaluation`、`abort-run`、`append-message`、`probe-tool`、`provide-approval`、`run-quality`、`request-promotion`、`supervise_task`、`supervise_loop` 和三类 profile 控制动作已接入账本：外部 AI 可通过 app-local HTTP、`task-client` 或 `task-tools` 把监督回合摘要、监督评估、停止请求、补充消息、内部工具试调用、批准/拒绝、质量验证、promotion 决策、执行 profile、权限 profile、插件 profile 写入 run ledger，`observe_task` 可读取。外部 AI 也可以用 `GET /tasks/:taskId/supervisor-events`、`task-client supervisor-events` 或 `velaros_self_iteration_supervisor_events` 读取专用监督事件流，直接拿到控制动作摘要、latestEventCreatedAt 和下一次轮询请求，不需要自己过滤通用 `/runs/events`。其中 `append-message` 会在内部 runner 等待输入时调用运行时输入接口，`provide-approval` 会在内部 runner 等待确认时调用运行时确认接口，两者成功时标记 `delivery=runtime-applied`；`probe-tool` 会按当前会话 profile 复用主进程内部 `ToolRegistry` 真实执行一次工具，返回可见性、权限、输出预览或阻塞原因，并标记 `delivery=external-executed`；`run-quality` 由外部 supervisor 在源码工作区执行模块化质量管线后写回结果，`request-promotion` 会在 `allowPromotion`、task/result status 和 evaluation 都通过后才执行 worktree promotion，`record-supervisor-turn` 记录外部 AI 的观察、决定、动作摘要、结果和下一步观察点，`supervise_task` 把 observe -> decision -> optional repair -> record 收成单步外部 supervisor 循环，`supervise_loop` 在预算内重复该循环并输出且写回 `ExternalSupervisorEvaluation`；开启 `verifyAfterAction` 时，它会在自动 repair 后把质量验证也纳入同一次循环和最终评估，profile 控制会影响下一轮 repair request。页面右侧的 `Supervisor Lane` 已接入这些账本轨迹，人工可以看到外部 AI 何时观察、判断、试工具、评估、停止、追加、授权、跑测试、promotion 或调参，以及哪些动作真正投递到了运行时。

Supervisor Lane 顶部会先显示一张事件源状态卡和一张监督概览。事件源状态卡显示当前来自专用 supervisor stream 还是 workspace ledger 兜底、是否正在刷新、当前 task/run、已读控制事件数和最近事件时间，并提供手动刷新入口；监督概览优先汇总最近一次外部评估，其次汇总最近一次监督回合和质量验证。概览包含最终结论、停止原因、修复次数、质量验证次数、最新质量状态、质量 run、suite、决策和下一步观察点，下面再展开完整事件时间线。页面 Lane builder 已以 `SelfIterationSupervisorEventSummary` 为展示输入；workspace ledger 的 raw events 会先归一化成这份摘要，外部 AI 通过 `supervisor-events` 拿到的 stream 也能复用同一条展示语义。Dev Console 在知道最新外部任务后会通过 app IPC 读取同一份 `SelfIterationService.getSupervisorEventStream()` 专用监督事件流；没有外部任务时再回退到 workspace raw ledger，因此 HTTP、CLI、MCP 风格工具和页面侧栏看到的是同一套控制动作摘要。

`observe_task` 的 decision 已读取 `supervisorProfile`：外部 AI 每记录一次 `record-supervisor-turn` 都会计入循环预算；达到 `maxSupervisorTurns` 后，系统会返回 `stop-budget-exhausted`，不再给出下一轮 repair handoff。`appendStrategy` 会转成 `suggestedSupervisorAction`，用于提示外部 AI 下一步应追加消息、记录回合、等待人工 review，还是显式提交 repair。

后台控制台：

- 在聊天区顶部显示最近后台事件。
- 显示准备账本、检查分身、按需启动、采集运行证据、派发模型、验证、恢复、错误和终止等事件。
- 目的是真正把后台行为推到前端，避免静默运行。

外部指令侧栏：

- 打开后和主聊天共享页面区域，右侧以只读时间线展示外部 AI / AI Manager 的指令。
- 侧栏读取 AI Manager history 和 supervisor event，不复用聊天输入框。
- 指令、来源、run/session、状态和摘要会作为可审计记录展示。
- 主机到分身的聊天 bridge 已移除；运行验证只通过截图、DOM、console 和 runtime error 证据完成。

## 旧闭环语义

旧的“一次闭环 / 监督闭环”语义保留为迁移背景，不再是主线入口。相关 UI 文案和 action 已收口到外部任务观测、debug 消息、运行证据和显式 repair handoff 上。旧流程中仍可复用的部分是账本、运行证据、target worktree 和 promotion 边界：

1. 使用当前用户输入作为闭环目标。
2. 创建或恢复 self-iteration run 账本。
3. 检查当前分身状态和诊断信息。
4. 如果没有活跃分身，直接把账本、诊断和目标派发给主模型，由模型按需调度分身。
5. 如果已有活跃分身，或模型随后主动启动分身，才通过远程调试端口等待页面可用。
6. 需要 UI / fresh-start 证据时，采集分身截图、DOM 骨架、console、runtime error 和页面状态。
7. 不再通过分身聊天做验证；需要运行态确认时重新采集截图、DOM、console、runtime error 和质量验证结果。
8. 主模型把账本摘要、运行证据、外部指令和用户目标组合起来继续判断下一步。
9. 模型在隔离 worktree 中分析、修改、验证。
10. 验证失败时，只生成失败证据和 repair handoff；是否触发修复由外部 AI 或开发者显式决定。
11. 验证通过后，内部 AI 只输出证据、合入准备度、剩余风险和是否需要宿主重启。
12. promotion 是否执行由外部 AI / 开发者根据质量证据显式决定；页面不再解析聊天 marker 自动合入或自动重启宿主。

监督闭环不应再由页面自行自动续跑；长期监督闭环属于外部 AI 主导的开发流程，页面只展示状态、证据和可中止能力。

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
- 外部 AI 监督契约。
- 外部 AI 指令和监督事件账本。
- promotion handoff 和重启需求记录。

后续其他项目可以只复用 runtime target 的某一部分，例如只要“启动目标 + 采集运行证据”，不需要 self-iteration ledger、外部指令账本或 promotion。

## 持久账本

自我迭代状态不依赖单次聊天内存，而是写入持久账本。

核心记录：

- `SelfIterationRunRecord`
- `SelfIterationEventRecord`
- run status / phase / currentStep
- continuation brief
- verification evidence
- target diagnostic
- target runtime snapshot
- promotion handoff / restart requirement

重启恢复不再由 renderer 聊天 marker 自动触发；外部 AI / 开发者根据 run ledger 和任务报告决定是否重启后继续任务。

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
- promotion result 会携带 changed files，供外部 AI / 开发者判断是否需要宿主重启。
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
- 最近 execution / trace summary。

这些证据会进入模型提示，也会进入外部指令侧栏或后台控制台。

## 项目文档路线与自维护

自我迭代不能依赖模型上一轮记忆来判断项目结构。外部 AI 创建任务、观察失败、准备 repair 或恢复运行快照时，都应能拿到完整项目路线，让外部 AI 先恢复上下文，再判断内部 AI 的问题应落到产品代码、提示词、工具、权限、测试还是文档。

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

内部 AI 产品开发任务收尾前必须运行与改动范围匹配的质量门禁；早期最低边界是完整架构测试：

```bash
bun run scripts:run check:architecture
```

如果本轮改动还涉及类型、单测、构建、UI 或运行时行为，模型可以在此基础上补充更窄或更广的验证，但不能用局部测试替代完整架构测试。验证失败时要保留失败证据，基于证据修复并重跑。

## 模型提示约束

外部 AI 下发给内部 AI 的任务提示会明确要求模型：

- 先检查 git diff 和相关文件。
- 按项目文档路线恢复当前架构、模块、测试和文档同步上下文，避免依赖过期记忆。
- 只在分身 worktree 中做聚焦改动。
- 不触碰当前已有并行任务声明禁止的范围，例如模型路由相关文件。
- 修改后运行 `bun run scripts:run check:architecture` 作为完整架构测试，必要时补充相关验证。
- 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。
- 涉及 fresh-start 行为时重启运行目标并重新采集运行证据。
- 不再使用主机-分身对话验证；需要补充指令时由外部 AI / AI Manager 写入指令账本，页面只展示可审计摘要。
- 破坏性命令或不可逆 git 操作必须等待确认。
- 只有外部 AI / 开发者明确准备 promotion 时，才进入 promotion handoff；如果 main/preload/shared/启动配置或冷启动行为需要宿主重启，内部 AI 只在任务报告中说明原因和风险。

renderer 不再解析聊天 marker 自动触发合入或宿主重启；Dev Console 只展示 evidence、decision、worktree 摘要和人工可操作的 debug 入口。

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
- 外部任务 decision 展示。
- 每轮自我迭代提示注入项目文档路线和自维护规则。
- 最大轮次预算。
- 失败验证 repair handoff。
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
- 外部 AI 指令只读侧栏。
- Supervisor Lane / AI Manager 指令和控制动作展示。
- 后台控制台事件流。
- 外部任务决策卡片的首版观测详情：展示 request、runner、quality evidence、evaluation nextActions/signals、recent events 和 repair handoff。
- promotion 前分身重启验证。
- promotion 后由外部 AI / 开发者根据 changed files 和质量证据决定是否重启宿主。

仍需继续增强：

- 外部 AI supervisor observation 还需要进一步产品化为完整任务详情页，包括多任务历史、完整 event tail、artifact 打开入口和跨轮 repair 对比。
- 分身侧完整 execution graph 还没有以专门可视组件展示，只展示最近 trace summary 和对话结果。
- DOM / console / screenshot 现在主要进入 snapshot 和提示，后续可以进一步做成消息流卡片。
- 分身进程日志还没有做成可展开消息组件。
- promotion 冲突只支持 ff-only，遇到非快进需要人工处理。
- 内部 AI 任务的“完成质量”仍依赖外部 AI 读取 quality evidence 和 evaluation 后判断；系统已加结构化证据，但不是形式化证明。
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
- `src/renderer/src/features/devConsole/aiManager/aiManagerHistoryTimeline.ts`
- `src/renderer/src/features/devConsole/selfIteration/selfIterationExternalTaskDecision.ts`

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
