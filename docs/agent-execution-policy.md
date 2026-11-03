# Agent 执行策略

## 所有权与接入

通用默认策略由 Platform 的 `act/runtime/utils/execution-policy.ts` 维护，经 RuntimeSession 的指令清单装配。Desktop 不再维护默认执行、委派和交付策略，只保留产品身份、语言、执行卡片、记忆使用和显式模式等宿主约束。

Desktop 将本次请求的原始 `reasoningLevel` 作为 `executionDepth` 经 ConversationRuntime、WorkspaceSession 传给 `createRuntime`。执行策略独立于供应商实际推理参数，不从 ModelDriver 推断，也不因供应商回退而改变；不增加 UI 设置或模型分类请求。

## 档位与边界

- low：优先快速准确完成，走最短可靠路径，局部执行与针对性验证。
- medium：理解直接上下游、主要影响和已有惯例，平衡效率与稳妥；未指定使用此档。
- high：非简单任务先核实任务目标与边界、关键流程和依赖、约束影响、方案依据与验收方式，再执行。
- xhigh：进一步分析跨模块耦合、兼容性和重要替代方案，验证系统交互风险。
- max：进一步挑战关键假设、寻找反例与高代价失败情形，高风险变更明确回退和验收方式。

全貌只指任务相关全貌，不是整个仓库。关键流程与影响边界已有依据，剩余未知不再影响方案和安全性时停止调查；证据推翻假设时重新定位。轻度不削弱安全、授权和必要检查，深度不要求固定工具次数、长回复、计划文件或扩大简单任务。

low/medium 默认不主动委派，用户明确要求协作例外；high/xhigh/max 允许按独立交付、并行、专门能力或复核收益主动委派，不强制协作。业务子任务继承档位但只调查被分配范围，专项模型保留自己的有界流程。

## 验证与交付

Platform 的 host-instructions 测试通过真实 Runtime 请求检查五档、默认值、输入拒绝与主子继承；Desktop 指令测试检查不重复注入通用策略、语言及显式模式保留，conversation runtime 测试检查原始档位传递到主子请求。

这些检查证明策略装配，不证明真实模型的速度或成功率改善。真实 A/B 应固定模型、推理参数、工具和工作区初态，对比简单查询、局部修复、跨模块和高风险任务的成功率、总耗时、遗漏、返工及无效调查。

本次公开合同新增可选 `VelarosRuntimeOptions.executionDepth`；旧宿主未指定时使用 medium。没有更改模型能力合同、权限、协议或预算。Desktop 需要消费包含此合同的 Platform 构建；正式依赖仍按发布快照更新，不伪造发布版本或源码身份。源码修改不会热更新已运行应用，生效需要更新依赖、构建并重启。

## Desktop worker 单次时限

`WorkspaceSession` 通过命名常量 `WorkerRunTimeoutMs`，显式装配 `agents.profiles.worker.limits.timeoutMs = 14_400_000`（4 小时），不再继承 Platform 的 3_600_000（1 小时）默认值。原有 `turns`、`modelCalls` 和 `modelTokens` 已为 `Number.MAX_SAFE_INTEGER`，保持不变；worker 并发仍为 4，不改 Platform 默认或账户配额。

这是单次激活的上限，不是保证持续运行四小时。Platform 的 `ComposedRuntime.openChild` 合并 profile limits 后交给 `ModelToolRuntime.begin`，实际 deadline 取当前时间加单次时限、祖先期限和父任务硬期限的最小值；父取消和关闭仍会中止子任务。子任务模型经 `BudgetedModelDriver` 记入父任务预算，全部祖先的剩余用量与供应商/账户限制仍有效。

`agents.resume` 保留同一子任务的累计模型调用/token 记账，不会清空总额度；重新激活时取得新的单次运行窗口，但不能延长父任务硬期限。上下文续段也不等于重新派发任务或刷新父截止时间。Platform `act/runtime/test/act-children.test.mjs` 中的 “child budget stops expose the reason, preserve accounting on resume, and clear after recovery” 是累计用量合同的既有回归。

独立回归 `tests/scripts/conversation/workerBudget.test.mjs` 打包真实 `WorkspaceSession`，使用已安装的公开 Platform 包，实际调用 `agents.profiles/start/wait`，检查 14_400_000、原有三个最大安全整数预算，以及子任务帧的运行期限；另外实际触发父取消和短父期限，确认子模型收到取消并收束。它由 `scripts/checks/runTests.mjs` 的 `.test.mjs` 发现规则纳入测试，不依赖源码正则。测试不等待四小时，也不证明真实模型成功率或长时稳定性。

更新代码并构建、重启 Desktop 后，新建运行时中的新任务才采用此配置；当前运行中的任务和已经捕获的 deadline 不会热更新。
