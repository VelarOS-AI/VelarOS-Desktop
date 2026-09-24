# Platform / Desktop Agent Harness 修复与架构评估

本次完成了正确性修复、执行装配与宿主边界收口，并将正式交付收敛到 Platform 0.6.14。Desktop、Workbench、Termel 统一对齐同一组注册表包，冻结安装及各产品最终检查作为发布门禁。现有领域分层可以继续发展：默认执行工厂、Desktop 会话控制面、存储提交回执、Termel 主任务与 worker 共用执行栈、工具发现与权限共享、模型场景归属和能力上下文收窄均已落地。

## 已落地的修复

| 范围 | 问题与修复后的行为 |
| --- | --- |
| Platform 工具执行 | 取消监听覆盖执行前准备与审批；工具结束失败时仍保持 call/result 配对，停止后续执行；并发结果汇总保留真实失败。 |
| Platform 回合控制 | 循环防护按 run 隔离；引导消息在 clear/seal 后不会复活；结束判定与新输入接纳保持一致。 |
| Platform 上下文 | 对重复蒸馏内容保留有界身份记录；工具空间替换提供当前回合反馈。 |
| Desktop 外部引擎 | 提前登记取消入口，覆盖提示词准备、启动、恢复连接；Claude 恢复按完整用户消息推进游标。 |
| Desktop 存储 | 同步退出保存会阻止旧异步快照覆盖；多文件准备全部结束后再提交；删除先关闭写入，迟到保存不能重建会话。 |
| Desktop 流恢复 | 输出写入恢复日志并同步成功后发送；按实际应用到会话的字符偏移和序号保存 checkpoint；启动回放、实时缺口补取共用顺序入口。 |
| 后台任务 | 任务正文与终态存盘成功后确认该 run 的日志；失败保留恢复数据；删除先取消并等待执行收尾；旧的到期扫描触发前重新读取任务。 |
| Hook 任务入口 | 回执等待主进程真正接纳，commandId 去重并校验内容；超时票据失效，迟到提交不能重复起跑；对象字段顺序不影响指纹。 |
| Agent Mod | 先预检再发布；装配失败回滚并展示真实拒绝/降级状态；发现阶段错误可以被诊断和重试。 |
| Workbench | 模型实际使用的工具 schema 与上下文预算估算共享同一规范化结果。 |
| CI | 干净检出不再因为没有工作区差异而跳过类型检查；PR 基于比较基点选择分区，缺少可靠基点时检查全部分区。 |

正式交付使用 Platform `v0.6.14`，源码为 `b36cdf46ae33cac6bab9f3d68fe3ae81b37709b8`。三个产品的依赖图都必须只解析出一个 Agent 物理实例，并通过冻结安装与注册表产物比对后进入产品发版。

## 已实现的架构收口

以下三项是前一阶段的结构基础；默认工厂在本轮继续接入 Termel。各项保留既有领域 owner，只集中必须共同维护的契约。

| 范围 | 当前实现 | 验证及边界 |
| --- | --- | --- |
| 默认执行栈工厂 | Platform `packages/agent/src/agent/runner/AgentExecutionStack.ts` 提供 `createAgentExecutionStack`，内部配对 ModelRuntime、TurnRunner、RunContext、SoloLoop 及可选 QueryLoop；`createRunner` 复用同份工具面、提示词策略和执行限制。Desktop `src/main/legacy/execution/Runtime.ts` 采用工厂与 `createRunner`；Workbench `src/main/agent/WorkbenchAgentExecutionStack.ts` 采用工厂的 `executeSolo`。Termel `packages/termel-runtime/src/agent-execution-stack.ts` 让主执行与 worker 共用工厂。 | 维护回归覆盖主/子 Agent、共享 seams、取消、工具失败和结束语义。Termel 通过 lifecycle、modelRetry 和工具调用身份适配保留产品行为；正式包安装后的完整 check 已通过。 |
| 会话控制面 | Desktop `src/main/platform/conversation/impl/SessionExecutionRouter.ts` 只按 folder execution binding 选择 owner；ChatService 的 submit/status/pending/input/guidance/approval/cancel 经统一端口派发。`Chat_Send` 等本条 accepted，completed 独立观察；Hook 去重保留期从真实完成开始。原生引擎只消费 `engineOverrides`，准备与恢复继续由原 coordinator 持有。 | 定向矩阵已覆盖绑定路由、准入/完成分离、原生准备取消、恢复查询与 Hook 去重。公开 `ChatKernelSessionBridge.submit` 在独立安装包中通过 5 项逐条回执、合并输入和取消测试。 |
| 存储提交回执与任务事务 | `StorageCommitReceipt` 区分 committed 与 not-committed；StateStore 返回该结果，ChatService 仅在 committed 后推进对应 checkpoint。Scheduled transcript 原子保存后返回回执，由 runner 带回本次终态提交结果，Service 结合运行记录提交成功确认本轮 WAL。Flagged `finishRun` 在同一 SQLite 事务内提交正文、状态和摘要，再返回 committed record。 | 回执表示所属存储 owner 的提交结果；运行结束和 UI 收到事件不能替代它。检查写入失败保留 WAL、本轮确认不越过旧缺口、确认后释放运行互斥与删除封口；跨文件/数据库不宣称具有同一事务的断电原子性。 |

## 本轮 2 / 3 / 4 的落地情况

这些能力已纳入 Platform 0.6.14 的公共包边界并接入三个产品。公共契约与产品职责如下。

| 范围 | 当前实现 | 保留的边界 |
| --- | --- | --- |
| 2：工具发现与权限元数据 | Agent 的公共 `tool-contract` 入口导出 `ToolContractDiscoveryDescriptors` 与 `readToolSchemaDiscoveryNames`。Platform facade 和 Termel gateway 共用 `tooling:schema` 的 `{ names: string[] }`，一次查询 1–12 个名称。Computer 的 `/contracts` 导出 `ComputerOperationMetadata` 与 `ComputerToolOperations`，Kernel 执行声明与 Termel 目录投影取自同一份元数据。 | 工具可见性、审批和本地/远程权限闸门仍由宿主持有；元数据不能替代执行授权。Workbench 继续复用已统一的实际 schema 与预算计算。 |
| 3：模型请求与场景归属 | Model 的 `ModelRequestClient` 只提供通用文本、流和结构化请求。Desktop 的 `AssistanceService`、`ContextDistillerWiring`、`SubAgentGuidanceRelayService`、Scheduled Tasks 和 `ProjectGitMessage` 各自持有场景提示词、schema、限制和输出校验；Workbench 的 `WorkbenchInlineCompletion` 持有光标上下文与空结果回落。 | Model 持有 provider 解析、通用传输和请求转换；Agent 持有回合请求端口与安全重试。场景通过公开工厂 `createModelRequestClient` 创建请求客户端。 |
| 4：Development 窄端口 | `LanguageToolContext` 只要求 abortSignal、根路径、目录作用域和 `LanguageReadPort`；后者仅含 `listFiles`、`read`、`listSymbols`。`executeProjectCodeLanguageQuery` 接受此接口；Project 的目录 helper 也只要求 `runInDirectory`。 | 现有完整 Project 上下文结构兼容；需要图谱组合的集成入口保留其上下文。独立语言检查无需装配执行、审批或其它 Agent 能力。 |
| 4：Memory 显式树治理 | `mountMemoryAdapter` 接受已装配 `backend`，或既有 `store` 解析端口；二者互斥。`tree: { domain, idleSignal }` 单独启用树治理，返回的 `service` 可为空。Desktop composition 直接传入已装配后端并显式启用 tree，保留树 IPC、warmup 和关闭生命周期。 | 独立后端缺省只启用 capture/recall；后端名称不决定树治理。缺少权威后端、角色/能力不完整或同时提供两种选择源会明确失败。树 IPC 在未启用治理时返回本地化 unavailable。 |

Agent 的 `AgentRunLifecycle` 和 `AgentModelRetryPolicy` 通过每次 `executeSolo` 调用传入。`beforeTurn` 在工具面捕获和请求编译前等待宿主完成输入、压缩与工具更新；`onTurnSettled` 在 assistant/tool 历史落入后等待宿主处理，再决定下一回合。重试回调只在公共取消与重放安全检查通过后运行，宿主负责次数和 provider fallback；自定义策略下推理内容已经输出也会阻止连接重试。`allowPartialContinuation: false` 同时关闭部分输出续接和坏参数/中断工具参数触发的外层纠正回合，避免绕过宿主停止决定。派生工具上下文中的 `toolCallId` 保留模型调用身份，并传至宿主审批和执行记录。

`capabilityPorts.allocation.baselineToolNames` 由宿主的权限与可见性策略决定，仅包含本轮获准可见的工具。Termel、Workbench 提供其准入后的 baseline；Desktop 通过常驻发现工具与分页策略完成 bootstrap。`context.describeToolInputSchema` 服务工具发现与工具空间详情，读取时应使用对应的冻结 Registry 视图。

Provider 请求审计直接通过 SDK `asSchema` 物化同轮 `aiTools` 的实际定义，StreamTurn 与 QueryTurn 共同等待这一结果，支持异步 schema。异步准备期间卸载 provider 或覆盖同名工具，当前请求仍保留原 schema 与原可见工具集合；真正执行时继续校验实时注册签名并拒绝 stale 调用。

Termel 的主执行在这些边界持有 steer、历史压缩、持久化事件、用量、预算和目标延续；worker 使用同一执行器，显式关闭模型重试与部分输出续接。工作区、会话日志、审批和产品工具仍留在 Termel。生命周期结算与模型完成都不能替代前述存储提交回执。

## 正式包交付

Platform `v0.6.14` 交付九个包：Agent `0.6.10`、Model `0.6.0`、Computer `0.2.12`、Development `1.1.1`、Project `2.0.9`、Memory `0.4.1`、Browser `0.2.17`、Office 与 System `1.1.6`。源码提交 `b36cdf46ae33cac6bab9f3d68fe3ae81b37709b8` 对应的 main 和 tag 已推送到官方远端。

本地维护入口使用 `release:local v0.6.14 --only agent,model,computer,development,project,memory,browser,office,system`：它顺序执行冻结安装、完整 `bun run check` 和新构建，并在每个包发布前重新核验源码、官方远端 tag、工作树与 tarball 摘要，发布的就是已验证的那份 artifact。

Desktop、Workbench、Termel 的 manifest 与锁文件统一采用上述九包版本，并以 frozen install 验证注册表解析。每个依赖图都只允许一个 Agent 物理实例。交付证据 `published-artifacts.json`、`consumer-graph-verification.json` 和 `installed-payload-verification.json` 分别记录发布身份、依赖解析和安装文件比对。

API 迁移说明集中在 Platform 的 `docs/engineering/platform-0.6.14-migration.md`。维护门 `check:host-contract-consumer` 将完整第一方依赖闭包打包后独立安装，通过严格 NodeNext（`skipLibCheck: false`）、真实 Agent 执行和 Computer 浏览器契约构建，持续验证公共声明、运行行为与窄宿主端口。

## 本轮演进收口

前述两项演进已落实为机器门禁。Platform 的隔离消费者会打包并安装八包完整依赖闭包，随后用本地确定性模型实际运行 Solo、Query、取消、工具 call/result 配对、schema 热更新和独立 Memory 文件后端。它验证的是发布 tarball 的声明与运行行为，不再只验证源码工作区里的类型关系。

Agent 新增稳定窄入口 `@velaros-ai/agent/runtime` 与 `@velaros-ai/agent/host`。前者承载高层执行栈，后者承载宿主注入端口与 Kernel 适配；根入口继续提供兼容面。公共 API 门保存 23 个发布入口、2,906 条声明记录及版本绑定，能区分新增、声明变化和删除。九个旧别名已标记弃用并保留至 Agent 1.0，新增代码应从窄入口装配。

Model 的结构化输出改为由 `FlexibleSchema` 推导返回类型；领域转换通过 `generateDecodedObject({ decodeOutput })` 显式完成，避免调用方用无关泛型覆盖 schema 真值。Development 的轻量语言读取路径改用自身的窄目录解析，不再运行时引入 Project 的 Agent 装配面。Browser、Computer、Memory、Office、Project、System 与 Development 的 Agent peer 范围统一为 `^0.6.10`，兼容的 Agent 补丁升级不再产生伪冲突；包内运行依赖继续精确锁定。根火车版本为 `0.6.14`，平台代仍为 `0.6`。

发布事务也已统一收口。Desktop、Workbench 与 Termel 都把候选完成回执作为最后一次远端写入；复用完成态前必须验证 Ed25519 目录签名、目录与 completion 的身份关系，以及每个远端资产的长度和 SHA-256。当前签名公钥从已有私钥派生，可选公钥表只用于旧 key 轮换。Workbench 的原生阶段回执升级为 schema v2，记录平台、架构、签名状态和验证证据，并支持只发布实际存在的 macOS scope；Termel 的 stable、beta、canary 都要求签名。孤立 completion 会在重试前移除，catalog 或 Cloud ingest 失败仍保持可恢复的 incomplete 状态。

构建工具链以各仓 `packageManager` 为 Bun 版本单一来源，所有 Actions 的 `setup-bun` 固定到同一提交。Desktop 当前统一使用 Bun 1.4.0；脚本语法门改为 TypeScript 解析器只读解析，避免 Bun 接管 `process.execPath` 后把语法检查变成脚本执行。

性能优化已有可执行预算。Workbench 生产 main 入口从 6.37 MB 降到 3.35 MB，renderer 主入口从 5.06 MB 降到 3.33 MB；完整工作区在打开项目后按需加载为 1.70 MB chunk，当前首屏 JS/CSS 为 4.14 MB。Desktop 与 Workbench 的 build、增量构建和正式打包入口都会检查 main、renderer 首屏、总体 JS/CSS 和最大资产预算，体积回退会直接阻断产物。

## 应稳定保留的职责

```mermaid
flowchart TD
  Product[产品 UI / 配置 / 权限策略] --> Host[产品装配层与宿主适配]
  Host --> Agent[Platform Agent 执行机制与协议]
  Host --> Storage[产品存储与提交回执]
  Agent --> Model[Platform Model 请求与计量]
  Agent --> Kernel[Kernel 能力契约与隔离]
  Kernel --> Capabilities[Project / Browser / Computer 等领域能力]
```

Platform 负责可跨产品复用的机制、协议和生命周期；产品负责最终装配、数据根、数据库/文件实现、Electron/TUI、原生进程和策略。共享能力优先进入现有领域包的公共子路径。进程拆分应由故障隔离或实测资源瓶颈驱动。

聊天持久化的当前权威关系也应固定：StateStore 是会话正文快照；stream recovery WAL 用于补回尚未保存的流；影子账本用于观察和校验。后台任务的正文与终态仍由各自存储 owner 持有。恢复日志的确认必须来自这些 owner 的成功保存。

## 验证记录

以下为正式注册表包的最终验证结果。检查使用既有分区与资源限制。

| 检查 | 结果 |
| --- | --- |
| Platform 发布质量门 | 完整 `bun run check` 及发布前新构建通过，包含类型、测试、suite、lint、架构/样式和发布 gates。 |
| 发布身份与产物 | 九包正式发布；逐包记录源码 SHA、tag、tarball SHA256 和 registry integrity，并在发布前重验。 |
| 三产品冻结安装 | Desktop、Workbench、Termel 全部通过，各只有一个 Agent 物理实例。 |
| 正式包文件比对 | 已安装包文件与实际发布 artifact 逐项一致，archive hash 与发布记录一致。 |
| 公共宿主契约 | `check:host-contract-consumer` 的八包 tarball 隔离安装、严格 NodeNext 声明检查及 Computer 浏览器契约构建通过。 |
| Desktop | 正式包下 19 个类型分区、`build:incremental`、10 项定向测试通过。 |
| Workbench | 正式包下 typecheck、生产构建、产品边界检查通过；三个文件共 17 项测试通过。 |
| Termel | 正式包下 `bun run check` 通过，含类型检查、259 项测试和产品构建。 |

本轮源码增量另通过以下自动检查：Platform 的 17 包构建、全仓类型、lint、测试套件、37 项代码风格和全部架构/发布门；Desktop 在 Bun 1.4.0 下通过 33 项发布事务测试、脚本契约和 19 个类型分区；Workbench 通过完整 `bun run check`、25 项发布回执测试与生产体积预算；Termel 通过完整 `bun run check`，其中发布脚本 37 项测试通过。四仓 workflow YAML 也已完成语法解析。

修复过程中运行的定向回归也保留为行为证据：Platform Agent 491 项测试及独立公共入口回归；Desktop 存储维护测试 48 项、流恢复门 11 项、任务提交回执门 8 项；引擎/控制面测试 13 项、Hook 提交及长任务去重 7 项、Agent Mod 接线 67 项断言。它们覆盖正文保存失败、旧终态误确认、事务回滚、删除封口、Sidecar 写入拒绝、主/子 Agent 执行与逐条提交回执。

能力上下文迁移的定向检查包括 Development 5 项、Memory adapter/verbs/turn recall 15 项、Desktop Memory IPC/Mod/backend UI 9 项，以及 Memory store capability probe 37 项断言；capabilities architecture、memory boundaries 两道边界检查通过。公共消费者类型样例覆盖 Development 最小端口与 Memory 独立后端、显式 tree 两种装配。

请求 schema 快照修复通过 32 项聚焦测试，包含卸载/覆盖竞态与 Solo/Query 工厂执行；另用真实 Desktop ToolRegistry 完成 2 项 probe，分别证明卸载和覆盖后原 schema 保留、实际 stale 执行被拒绝。修改文件的聚焦 lint、37 项架构样式检查及 diff 空白检查通过。

Vite 的通用 500 kB 提示仍会标出 Mermaid、语法资源和工作区等按需功能块；正式门禁按首屏依赖、总体积和最大单块分别计量，避免把异步功能资源和启动回退混为同一信号。

自动检查使用隔离临时数据和可控执行/IPC 替身；重启恢复通过重新创建 Store 实例验证。文件提交队列保证本进程写入顺序，跨多个文件的突然断电原子性不在此保证内。
