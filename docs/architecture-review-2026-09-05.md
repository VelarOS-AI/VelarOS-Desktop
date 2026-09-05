# Platform / Desktop Agent Harness 修复与架构评估

本次完成了正确性修复、执行装配与宿主边界收口，并交付 Platform 0.6.13 正式包。Desktop、Workbench、Termel 已安装注册表版本，冻结安装及各产品最终检查全部通过。现有领域分层可以继续发展：默认执行工厂、Desktop 会话控制面、存储提交回执、Termel 主任务与 worker 共用执行栈、工具发现与权限共享、模型场景归属和能力上下文收窄均已落地。真实应用验收由用户完成。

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

正式交付使用 Platform `v0.6.13`，源码为 `a071b7d9429d2b8e239eb963ca90b7d1e106a89d`。三个产品的依赖图各只有一个 Agent 物理实例；21 份已安装包的 8,653 个文件与实际发布 artifact 全部一致。

## 已实现的架构收口

以下三项是前一阶段的结构基础；默认工厂在本轮继续接入 Termel。各项保留既有领域 owner，只集中必须共同维护的契约。

| 范围 | 当前实现 | 验证及边界 |
| --- | --- | --- |
| 默认执行栈工厂 | Platform `packages/agent/src/agent/runner/AgentExecutionStack.ts` 提供 `createAgentExecutionStack`，内部配对 ModelRuntime、TurnRunner、RunContext、SoloLoop 及可选 QueryLoop；`createRunner` 复用同份工具面、提示词策略和执行限制。Desktop `src/main/execution/Runtime.ts` 采用工厂与 `createRunner`；Workbench `src/main/agent/WorkbenchAgentExecutionStack.ts` 采用工厂的 `executeSolo`。Termel `packages/termel-runtime/src/agent-execution-stack.ts` 让主执行与 worker 共用工厂。 | 维护回归覆盖主/子 Agent、共享 seams、取消、工具失败和结束语义。Termel 通过 lifecycle、modelRetry 和工具调用身份适配保留产品行为；正式包安装后的完整 check 已通过。 |
| 会话控制面 | Desktop `src/main/chat/SessionExecutionPort.ts` 只按 folder execution binding 选择 owner；ChatService 的 submit/status/pending/input/guidance/approval/cancel 经统一端口派发。`Chat_Send` 等本条 accepted，completed 独立观察；Hook 去重保留期从真实完成开始。原生引擎只消费 `engineOverrides`，准备与恢复继续由原 coordinator 持有。 | 定向矩阵已覆盖绑定路由、准入/完成分离、原生准备取消、恢复查询与 Hook 去重。公开 `ChatKernelSessionBridge.submit` 在独立安装包中通过 5 项逐条回执、合并输入和取消测试。 |
| 存储提交回执与任务事务 | `StorageCommitReceipt` 区分 committed 与 not-committed；StateStore 返回该结果，ChatService 仅在 committed 后推进对应 checkpoint。Scheduled transcript 原子保存后返回回执，由 runner 带回本次终态提交结果，Service 结合运行记录提交成功确认本轮 WAL。Flagged `finishRun` 在同一 SQLite 事务内提交正文、状态和摘要，再返回 committed record。 | 回执表示所属存储 owner 的提交结果；运行结束和 UI 收到事件不能替代它。检查写入失败保留 WAL、本轮确认不越过旧缺口、确认后释放运行互斥与删除封口；跨文件/数据库不宣称具有同一事务的断电原子性。 |

## 本轮 2 / 3 / 4 的落地情况

这些能力已随正式包交付并接入三个产品。公共契约与产品职责如下。

| 范围 | 当前实现 | 保留的边界 |
| --- | --- | --- |
| 2：工具发现与权限元数据 | Agent 的公共 `tool-contract` 入口导出 `ToolContractDiscoveryDescriptors` 与 `readToolSchemaDiscoveryNames`。Platform facade 和 Termel gateway 共用 `tooling:schema` 的 `{ names: string[] }`，一次查询 1–12 个名称。Computer 的 `/contracts` 导出 `ComputerOperationMetadata` 与 `ComputerToolOperations`，Kernel 执行声明与 Termel 目录投影取自同一份元数据。 | 工具可见性、审批和本地/远程权限闸门仍由宿主持有；元数据不能替代执行授权。Workbench 继续复用已统一的实际 schema 与预算计算。 |
| 3：模型请求与场景归属 | Model 的 `ModelRequestClient` 只提供通用文本、流和结构化请求。Desktop 的 `ChatAuxiliaryModelTasks`、`ContextDistillerWiring`、`SubAgentGuidanceRelayService`、Scheduled Tasks 和 `ProjectGitMessage` 各自持有场景提示词、schema、限制和输出校验；Workbench 的 `WorkbenchInlineCompletion` 持有光标上下文与空结果回落。 | Model 持有 provider 解析、通用传输和请求转换；Agent 持有回合请求端口与安全重试。`ModelRequestService` 是弃用的构造器/类型别名，旧业务方法的消费者必须迁移到对应场景 owner。 |
| 4：Development 窄端口 | `LanguageToolContext` 只要求 abortSignal、根路径、目录作用域和 `LanguageReadPort`；后者仅含 `listFiles`、`read`、`listSymbols`。`executeProjectCodeLanguageQuery` 接受此接口；Project 的目录 helper 也只要求 `runInDirectory`。 | 现有完整 Project 上下文结构兼容；需要图谱组合的集成入口保留其上下文。独立语言检查无需装配执行、审批或其它 Agent 能力。 |
| 4：Memory 显式树治理 | `mountMemoryAdapter` 接受已装配 `backend`，或既有 `store` 解析端口；二者互斥。`tree: { domain, idleSignal }` 单独启用树治理，返回的 `service` 可为空。Desktop composition 直接传入已装配后端并显式启用 tree，保留树 IPC、warmup 和关闭生命周期。 | 独立后端缺省只启用 capture/recall；后端名称不决定树治理。缺少权威后端、角色/能力不完整或同时提供两种选择源会明确失败。树 IPC 在未启用治理时返回本地化 unavailable。 |

Agent 的 `AgentRunLifecycle` 和 `AgentModelRetryPolicy` 通过每次 `executeSolo` 调用传入。`beforeTurn` 在工具面捕获和请求编译前等待宿主完成输入、压缩与工具更新；`onTurnSettled` 在 assistant/tool 历史落入后等待宿主处理，再决定下一回合。重试回调只在公共取消与重放安全检查通过后运行，宿主负责次数和 provider fallback；自定义策略下推理内容已经输出也会阻止连接重试。`allowPartialContinuation: false` 同时关闭部分输出续接和坏参数/中断工具参数触发的外层纠正回合，避免绕过宿主停止决定。派生工具上下文中的 `toolCallId` 保留模型调用身份，并传至宿主审批和执行记录。

`capabilityPorts.allocation.baselineToolNames` 由宿主的权限与可见性策略决定，仅包含本轮获准可见的工具。Termel、Workbench 提供其准入后的 baseline；Desktop 通过常驻发现工具与分页策略完成 bootstrap。`context.describeToolInputSchema` 服务工具发现与工具空间详情，读取时应使用对应的冻结 Registry 视图。

Provider 请求审计直接通过 SDK `asSchema` 物化同轮 `aiTools` 的实际定义，StreamTurn 与 QueryTurn 共同等待这一结果，支持异步 schema。异步准备期间卸载 provider 或覆盖同名工具，当前请求仍保留原 schema 与原可见工具集合；真正执行时继续校验实时注册签名并拒绝 stale 调用。

Termel 的主执行在这些边界持有 steer、历史压缩、持久化事件、用量、预算和目标延续；worker 使用同一执行器，显式关闭模型重试与部分输出续接。工作区、会话日志、审批和产品工具仍留在 Termel。生命周期结算与模型完成都不能替代前述存储提交回执。

## 正式包交付

Platform `v0.6.13` 已发布九个包：Agent `0.6.9`、Model `0.5.0`、Computer `0.2.11`、Development `1.1.0`、Project `2.0.8`、Memory `0.4.0`、Browser `0.2.16`、Office 与 System `1.1.5`。源码提交 `a071b7d9429d2b8e239eb963ca90b7d1e106a89d` 对应的 main 和 tag 已推送到官方远端。

Actions run `33961895633` 因账单状态未能启动 job。发布通过维护入口 `release:local v0.6.13 --only agent,model,computer,development,project,memory,browser,office,system` 完成：冻结安装、完整 `bun run check` 和新构建通过，每个包发布前重新核验源码、官方远端 tag、工作树与 tarball 摘要，发布的就是已验证的那份 artifact。

Desktop、Workbench、Termel 已更新各自 manifest 与锁文件，完成正式注册表安装和 frozen install。每个依赖图都只有一个 Agent 物理实例。交付证据 `published-artifacts.json`、`consumer-graph-verification.json` 和 `installed-payload-verification.json` 分别记录发布身份、依赖解析和安装文件比对；21 份安装包共 8,653 个文件全部一致。

API 迁移说明集中在 Platform 的 `docs/engineering/platform-0.6.13-migration.md`。维护门 `check:host-contract-consumer` 将八包完整第一方依赖闭包打包后独立安装，通过严格 NodeNext（`skipLibCheck: false`）和 Computer 浏览器契约构建，持续验证公共声明与窄宿主端口。

## 后续演进建议

跨产品升级应持续验证打包产物。Desktop、Workbench、Termel 的已发布包行为矩阵需要覆盖取消、工具 call/result 配对、生命周期、提交回执、流恢复与权限元数据；版本升级通过这些检查后再进入产品。

执行栈工厂已提供正式装配入口，公共 API 仍需随消费者迁移整理：`packages/agent/src/index.ts` 与 `packages/agent/src/agent/index.ts` 当前导出不少内部执行步骤。将正式运行时、协议和扩展点划清，消费者迁移完成后收窄内部导出，降低普通内部重构对产品的影响。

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
| 正式包文件比对 | 21 份安装包、8,653 个文件与实际发布 artifact 一致，archive hash 与发布记录一致。 |
| 公共宿主契约 | `check:host-contract-consumer` 的八包 tarball 隔离安装、严格 NodeNext 声明检查及 Computer 浏览器契约构建通过。 |
| Desktop | 正式包下 19 个类型分区、`build:incremental`、10 项定向测试通过。 |
| Workbench | 正式包下 typecheck、生产构建、产品边界检查通过；三个文件共 17 项测试通过。 |
| Termel | 正式包下 `bun run check` 通过，含类型检查、259 项测试和产品构建。 |
| 真实应用与模型服务验收 | 由用户使用构建产物完成。 |

修复过程中运行的定向回归也保留为行为证据：Platform Agent 478 项测试及独立公共入口 63 项回归；Desktop 存储维护测试 48 项、流恢复门 11 项、任务提交回执门 8 项；引擎/控制面测试 13 项、Hook 提交及长任务去重 7 项、Agent Mod 接线 67 项断言。它们覆盖正文保存失败、旧终态误确认、事务回滚、删除封口、Sidecar 写入拒绝、主/子 Agent 执行与逐条提交回执。

能力上下文迁移的定向检查包括 Development 5 项、Memory adapter/verbs/turn recall 15 项、Desktop Memory IPC/Mod/backend UI 9 项，以及 Memory store capability probe 37 项断言；capabilities architecture、memory boundaries 两道边界检查通过。公共消费者类型样例覆盖 Development 最小端口与 Memory 独立后端、显式 tree 两种装配。

请求 schema 快照修复通过 32 项聚焦测试，包含卸载/覆盖竞态与 Solo/Query 工厂执行；另用真实 Desktop ToolRegistry 完成 2 项 probe，分别证明卸载和覆盖后原 schema 保留、实际 stale 执行被拒绝。修改文件的聚焦 lint、37 项架构样式检查及 diff 空白检查通过。

当前构建仍提示部分 chunk 大于 500 kB；架构守卫包含依赖版本和代码风格警告。后续可结合启动耗时、实际加载路径和专项清理处理。

自动检查使用隔离临时数据和可控执行/IPC 替身；重启恢复通过重新创建 Store 实例验证。用户侧真实应用验收可覆盖主/子任务、取消和恢复、工具审批、聊天辅助任务、编辑器补全及 Memory 树界面；测试记录与人工验收分别保留。文件提交队列保证本进程写入顺序，跨多个文件的突然断电原子性不在此保证内。
