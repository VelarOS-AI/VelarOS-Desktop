# Agent 任务链路实现与验收

日期：2026-09-08。源码与隔离候选验收完成；改动保留在 Desktop、Platform 两个仓库工作区。

共享约定见 [Agent 任务语义](../../VelarOS-Platform/docs/decisions/0002-agent-task-semantics.md)，Desktop 入口与所有权见 [Agent Runtime](modules/agent-runtime.md)，记忆和交接边界见 [会话上下文控制](modules/agent-context-controls.md)。

## 已闭合的链路

| 层次 | 结果 | 主要回归证据 |
| --- | --- | --- |
| 输入与模式 | 运行中指导与稍后执行分开；模式来自明确选择；附件、登录、验证和模式准备期间固定会话与执行归属 | composerSubmissionSemantics、chatSendAdmission |
| 准入与队列 | 等待真实接收回执再清原草稿；失败保留；视图切换、并发点击、编辑、任务删除和迟到回执维持正确归属 | queuedComposerDraftStore、chatSendAdmission |
| 停止与恢复 | 停止请求先进入正在停止，等待真实执行收束；原生超时/断线保留不确定性和恢复日志；准备中停止不能迟到启动 | NativeStopConfirmation、AgentEngines、chatLifecycleSettlement |
| 工具与授权 | 按动作收窄能力；拒绝只终止本次操作；主子 Agent 共用任务授权记录；授权可查询、撤销并实时更新 | taskApproval、toolOperationApproval、ToolContextProjection |
| 执行与交付 | 执行、目标和验证事实分开；收尾不自动完成未完成步骤；子任务失败/取消仍合并已发生修改 | runCompletion、soloGoalLifecycle、agentExecutionStack |
| 上下文与记忆 | 暂停来源约束发送前及运行期；读取和保存独立；自动与工具入口共享实时偏好；媒体不按 base64 正文预算 | userTextContext、contextGovernanceAccounting、TurnRecallCoordinator、SessionMemoryTools |
| 交接与证据 | 有效状态优先；目标会话拥有可独立读取的证据副本；源任务删除不破坏引用；种子按接收回执去重 | ContextHandoffTransfer、ContextPayloadStoreAdapter、sessionHandoffSeed |
| 公共契约与装配 | 事件、IPC、宿主接线和 UI 类型贯通；IPC 构建使用仓库声明的 JavaScript TypeScript 编译器，避免命中不兼容的 native 二进制 | 19 个命中类型分区、IPC 构建及风险分级门 |

## 第一轮验收结果

- Platform 聚焦回归：23 个文件，231 通过，0 失败。
- Desktop 使用候选依赖的合并回归：15 个文件，91 通过，0 失败。
- Desktop `bun run typecheck`：19 个命中分区通过，保持顺序、单分区 2GB/45 秒/低优先级边界。
- Agent、UI、Memory、System、Project 重新构建；安全打包后装入隔离 Desktop；逐包版本和整个 dist 内容哈希与构建产物一致。
- Desktop IPC 构建通过。7 项 Desktop 链路门通过；Platform 11 项契约门通过，另 Agent 浏览器出口门通过。
- Platform 86 个改动 TypeScript/TSX 文件 ESLint 通过；两仓 `git diff --check` 通过。
- 已用构建后的 toolbar/queue 控件做浏览器交互核验：稍后执行、正在停止禁用、停止后暂停和显式恢复。该控件夹具不替代安装版 Desktop 的真机验收。
- Platform 全仓 code-style 门仍失败：对照原始 HEAD `cff22aa`，两者均为 54 个 error、2 个 warning、19 个 info；本轮新增 error 为 0。既有问题主要位于 System 执行辅助代码和 Office，保留原门禁结果供后续整理。

## 发布消费边界

| 包 | 当前普通 Desktop 安装 | 本次已核验候选 |
| --- | --- | --- |
| Agent | 0.6.13 | 0.6.15 |
| UI | 0.2.30 | 0.2.33 |
| Memory | 0.4.3 | 0.4.5 |
| System | 1.1.8 | 1.1.9 |
| Project | 2.0.11 | 2.0.12 |
| Agent Lab | 0.1.1 | 0.1.2 |

候选版本尚待正式发布，之后需要同步 Desktop 版本要求和锁文件，并做安装版启动验收。普通 Desktop 的依赖安装与锁文件保持原状，当前验证结果只对应本次候选包组合。新增协议事件和联合类型要求穷举消费者同步分支，公共旧导出保持存在。

尚未提交的草稿队列在当前进程内保留，已接受输入的恢复状态按会话持久化。媒体精确 token 取决于供应商计量元数据，当前如实标记未知。已经进入 backend 的记忆写事务按原事务规则结束，关闭保存约束后续写入。

## 可复核产物

验证日志、测试文件清单、候选 tarball、源包一致性证明保存在：

`/var/folders/qp/3d1vmxms7jqcm8353whb8h_80000gn/T/velaros-task-semantics-validation-DhINWq`

关键记录：`desktop-typecheck.log`、`desktop-tests.log`、`platform-tests.log`、`desktop-gates.txt`、`platform-gates.txt`、`platform-code-style-comparison.txt`、`candidate-package-consistency.txt`。


## 第二轮：侧入口与异步生命周期

本轮继续沿产品操作、输入准入、执行、工具、存储和恢复检查，修复以下实际缺口：

| 链路 | 修复结果 | 回归证据 |
| --- | --- | --- |
| 组件操作与队列 | 组件提示共用组合器鉴权、预检、模式、技能与准入回执；失败留在原任务；新操作成功保持其他输入的暂停 | chatSideEntryAdmission、queuedComposerDraftStore |
| Hook 投递与重试 | 停止、删除和新轮阻断旧准备；同 commandId/messageId 重试以新 runId 分代；旧异常不能结束新投递 | chatSideEntryAdmission、VelarHookTaskDelivery |
| 确认卡 | 每卡唯一 confirmationId，主子执行、控制器、UI、IPC、原生引擎与 Hook 均精确匹配；批准和拒绝均恢复对应任务的流消费 | confirmationIdentity、EngineApprovalIdentity、HookPendingConfirmationProjection |
| 任务授权生命周期 | 删除时销毁共享授权对象；主执行、子执行、续跑执行的旧引用及迟到批准不能重建授权 | taskApprovalDisposal、taskApproval |
| 原生执行恢复 | 断线释放失效连接；旧轮输出和完成事件按 thread/turn 过滤；恢复建连失败保持原轮可恢复 WAL | NativeRecoveryOwnership、NativeStopConfirmation |
| 后台子作业 | 父作业已结束或被清理时，仍可取消并等待存活子代的实际清理完成 | backgroundJobLineageSettlement、backgroundJobsWaitAny |
| 活动上下文存储 | RMW、同步保存与删除共用写入世代；删除先封闭，迟到目标和约束写入不能重建文件 | ActiveContextStoreLifecycle |
| 交接期间偏好 | 逐字段保留目标任务在证据复制期间的主动修改，包括恢复默认值 | ContextHandoffTransfer、SessionContextPreferences |
| 调试与评测入口 | runtime 查询保留确认身份，CLI 使用 --confirmation-id；驱动只回复所见快照的 ID，脚本化动作在接收成功后消费 | drivers、CorpusRuntime |

最终合并回归：Platform 27 个文件、249 通过；Desktop 候选 23 个文件、132 通过；合计 381 通过、0 失败。这些数字包含第一轮相关回归，验证两轮改动可以共同工作。

Desktop `bun run typecheck` 的 19 个命中分区通过（最终 8.4 秒），保持既有顺序及资源边界。Agent、UI、Agent Lab 重建后，与已构建的 Memory、System、Project 一起安全打包；六包安装版本和完整 dist 内容哈希均与源构建产物一致。IPC 构建通过。

10 项 Desktop 门与 13 项 Platform 契约门通过；Platform 98 个改动 TypeScript/TSX 文件 ESLint 通过。全仓 code-style 门仍有原始 HEAD 已存在的 54 个错误，本轮新增 0；两仓 diff 检查通过。候选类型检查曾发现 Hook 查询投影漏传确认 ID，以及评测入口的 JSON 边界类型，两处已修复并重新验收。

第二轮复核产物目录：

`/var/folders/qp/3d1vmxms7jqcm8353whb8h_80000gn/T/velaros-agent-chain-round2.mHf7YgILL3`

关键记录：`desktop-typecheck.log`、`desktop-tests.log`、`platform-tests.log`、`desktop-gates.txt`、`platform-gates.txt`、`platform-eslint.log`、`candidate-package-consistency.txt`、`desktop-source-consistency.txt`、`platform-code-style-comparison.txt`，以及 `packages/` 下六个候选 tarball。

## 当前交付边界

本次结果对应源码与隔离候选组合。正式包发布、Desktop 依赖与锁文件升级、安装版启动验收仍按发布流程完成。确认 ID 的声明字段为可选，运行时的新卡回复要求精确匹配，因此 UI、IPC、Hook 客户端和评测驱动需要同步升级。

未提交草稿队列仍按当前进程生命周期保留；跨文件交接遵守各存储回执，不承诺断电时整体原子提交；媒体精确 token 依赖供应商计量。这些边界继续保留在任务语义约定中。

## 第三轮：系统范围审查

任务生命周期、Mod 权限、账号、Knowledge、调度、数据根独占、Sidecar 与宿主退出的共同语义及验收矩阵，见 [系统语义与审查矩阵](system-semantics-audit-2026-09-08.md)。
