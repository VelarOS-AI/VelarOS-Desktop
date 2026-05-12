# Agent Runtime

## 模块范围

- 代码目录：`src/main/agent/**`
- 上游：`ExecutionService`、`SoloExecutionService`、`TeamToolBroker`
- 下游：model adapter、tool registry、domain facade、event bus
- 相关测试：`src/test/main/agent/**`

## 职责

- 执行模型 loop。
- 构建 system prompt、runtime context、tool context。
- 管理角色、skills、prompt segments、工具可见性。
- 调度工具执行、写回 history、处理自动验证。
- 记录 coding session 状态。

## 不负责

- 不注册 IPC。
- 不直接依赖 renderer 状态。
- 不实现底层文件、命令、数据库读写。
- 不绕过 `ToolRegistry` 直接调用任意工具集合。

## 入口文件

- `AgentRunner.ts`：agent runtime 对外入口。
- `ToolExecutor.ts`：工具执行队列。
- `ToolExecutionPolicy.ts`：工具执行前权限和策略。
- `utils/AgentSoloModeStreamLoop.ts`：普通 stream loop。
- `utils/AgentQueryLoop.ts`：子 agent/query loop。
- `utils/AgentRunContextHelper.ts`：system prompt、turn context 和 coding reminder façade。
- `utils/AgentRuntimePromptStateBuilder.ts`：runtime prompt snapshot、runtime facts、browser/plan/widget hints 和 recent tool failure 摘要。
- `utils/AgentTurnContextPayloadBuilder.ts`：turn-context debug payload、可见工具/分类过滤和 message content 调试序列化。
- `utils/AgentDevEnvironmentPromptHelper.ts`：开发环境 prompt context、system tool hints、缓存和摘要格式化。**注意：`getDevEnvironmentPromptState` 当前已被 `AgentRuntimePromptStateBuilder` 停止自动调用，`devEnvironmentContext` 和 `projectExecutionWorkflow` 固定返回 `null`；此类仅剩 `getSystemToolPromptHints` 仍在使用。**
- `utils/AgentTurnHelper.ts`：一次模型 turn façade，保留 stream/query/history 对外方法和测试探针代理。
- `utils/AgentStreamTurnHelper.ts`：stream turn 的 `streamText` 调用、connection retry、turn state 和 assistant raw/history 收尾。
- `utils/AgentStreamConsumerHelper.ts`：fullStream chunk 消费、text/reasoning/raw/tool-call 事件分发、tool enqueue 和非可显示响应 fallback。
- `utils/AgentConnectionRetryHelper.ts`：connection retry、error fingerprint、transient error 判断和 retry delay。
- `utils/AgentStreamDiagnosticHelper.ts`：stream diagnostics façade，保留 recorder 和 raw text extractor 的稳定调用面。
- `utils/AgentStreamDiagnosticRecorder.ts`：stream part diagnostics、finish/usage/raw sample 记录、摘要和非可显示响应 fallback 文案。
- `utils/AgentRawStreamTextExtractor.ts`：OpenAI/Anthropic/DeepSeek raw chunk 的 reasoning 与 visible text 提取。
- `utils/AgentStreamDiagnosticTypes.ts`：stream diagnostics 与 raw sample 类型。
- `utils/AgentQueryTurnHelper.ts`：query turn 的模型调用、query tool call 执行和 query tool result 写回。
- `utils/AgentTurnHistoryHelper.ts`：assistant/model history 组装、tool result history 写回和 assistant raw content 映射。
- `utils/AgentHistoryHelper.ts`：history compaction façade，保留 context usage、sanitize、compact 和 fallback history API。
- `utils/AgentHistoryMessageHelper.ts`：message text preview、tool call id / result id 提取和 part 判别。
- `utils/AgentHistorySummaryHelper.ts`：compaction summary turn extraction façade，负责从 user/assistant/tool turn 提取目标、进展和高亮信息。
- `utils/AgentHistorySummarySections.ts`：compaction summary section 的创建、合并、渲染和当前结构化摘要解析。
- `utils/AgentHistorySummaryHighlightHelper.ts`：摘要中的决策、文件/模块、未决问题和验证状态高亮提取。
- `utils/AgentContextHelper.ts`：`ToolContext` 构建 façade，组合权限、角色、工具可见性和各 domain facade。
- `utils/AgentWorkspaceToolContextHelper.ts`：workspace tool context、workspace switch/mutation 授权和 workspace domain 代理。
- `utils/AgentBrowserToolContextHelper.ts`：browser tool context、browser runtime 激活校验、browser workspace 代理和页面操作转发。
- `CodingSessionTracker.ts`：coding session 工具使用、文件改动、验证状态、prompt feature 和工具分类状态 façade。
- `utils/CodingToolCallDeduper.ts`：重复能力加载、重复计划更新和重复验证工具调用拦截。
- `utils/CodingSessionEditResultHelper.ts`：编辑工具结果判定、非代码 artifact 过滤和 modified path 提取。
- `utils/CodingSessionVerificationHelper.ts`：verification 结果解析、active failure 提取、重复验证 fingerprint 归一化和通过状态判断。
- `reminders/RuntimeReminderScheduler.ts`：运行时提醒调度器，聚合 post-edit / 失败验证 / remind 等动态提醒；详见 [agent-reminders.md](./agent-reminders.md)。
- `reminders/CodingReminderProducers.ts`：内置 coding 类 producer（post-edit / failed-verification / remind）；新提醒在此声明而不是分散在 helper 里。
- `reminders/CodingReminderRenderers.ts`：所有 reminder 文案的纯渲染器；工具引用统一来自 ToolCategory，禁止硬编码工具名。
- `utils/AgentMemoryHelper.ts`：coding memory façade，保留记忆持久化、召回 context、策略提示和 task hint 的对外 API。
- `utils/AgentCodingMemoryPersistenceHelper.ts`：已验证 coding session 的 session/project/task memory upsert 输入构建。
- `utils/AgentCodingMemoryContextHelper.ts`：coding recall context、初始策略、执行护栏和验证失败恢复提示。
- `utils/AgentCodingMemoryToolFlowHelper.ts`：coding memory 建议工具流和具体起手动作生成。
- `utils/AgentMemoryTextHelper.ts`：用户/助手文本提取、任务 key、路径/符号提示和 recall query。
- `utils/AgentMemoryMetadataHelper.ts`：memory metadata 合并、session 排序、recall profile 和 profile lines。
- `roles/**`、`skills/**`、`prompts/**`：角色、技能、prompt 组成。

## 主流程

```text
ExecutionService / TeamToolBroker
  -> AgentRunner.stream()
  -> AgentRunContextHelper
  -> AgentContextHelper.buildToolContext()
  -> AgentSoloModeStreamLoop.execute()
  -> AgentTurnHelper.executeStreamTurn()
  -> AgentStreamTurnHelper.executeStreamTurn()
  -> AgentStreamConsumerHelper.consumeAssistantStream()
  -> ToolExecutor.enqueue()
  -> ToolExecutionPolicy.prepareExecution()
  -> VelaTool.execute()
  -> AgentTurnHelper.appendToolResultsToHistory()
```

## 关键状态

- `ModelMessage[]`：模型历史。
- `ToolContext`：工具可见的 domain/runtime facade。
- `CodingSessionTracker`：coding 任务中的工具、文件和验证状态。
- Coding memory：已验证 coding session 的项目/任务记忆、召回 context 和策略提示。
- `PromptRegistry`：prompt segment 组合结果。
- `core.brand-voice`：稳定头部品牌语气段，承载目标导向、默认寻找可行路径、简洁优雅和复杂度服从任务的长期原则。
- `runtime.execution-workflow`：聊天窗口通用执行闭环，覆盖目标识别、事实侦察、路线收敛、改动执行、集中验证和最终收口；代码/架构任务会额外得到默认代码闭环顺序。
- `runtime.project-execution-workflow`：已禁用自动注入。之前由当前开发环境摘要生成，现在固定返回 `null`；模型需要项目信息时主动调用 `get_project_info`。
- `runtime.self-iteration-workflow`：仅自我迭代开发上下文注入，约束当前 run、隔离工作区、分身验证人工批准、文档同步、promotion 准备度和宿主重启判断。
- `runtime.tool-capability-map`：运行时从工具注册表生成的动态能力地图，承载本轮已开放工具、可申请能力和工具可见性摘要。
- `runtime.internal-implementation-boundary`：内部实现安全边界，默认禁止透露 VelarOS 内部实现；仅 `developerContext=self-iteration-workbench` 放开。
- Compaction summary：早期 history 被压缩后的结构化摘要，需保持旧摘要兼容和 tool call/result 配对完整。

## 扩展点

- 新增角色：优先改 `roles/**` 和 skill provider，不在 loop 中写分支；角色 skill 只写角色独有能力边界，不重复品牌语气和全局规则。
- 新增 prompt 段：通过 `PromptRegistry` 和 segment catalog。
- 修改全局表达风格：优先改 `BuiltInPromptCatalog.ts` 的品牌语气段，并同步 [../prompt-architecture.md](../prompt-architecture.md)。
- 新增 runtime prompt facts、browser/plan/widget hint、项目化执行流程或 tool failure 摘要：优先改 `AgentRuntimePromptStateBuilder`。
- 新增或重命名工具：优先维护 `ToolRegistry`、`ToolCatalog`、工具描述和 feature 映射；prompt 通过动态能力地图读取，不在稳定段复制工具名。
- 新增开发环境 prompt 摘要或 system tool hints：修改 `AgentDevEnvironmentPromptHelper` 的 `getSystemToolPromptHints`。**不要重新开启 `devEnvironmentContext`/`projectExecutionWorkflow` 的自动注入**——此路已封禁，见 gotchas.md “Agent 行为”节。
- 新增会绕过全局自动批准的确认场景：通过 ToolContext 中的 execution API 传 `requireManualApproval`，并补充 AgentContextHelper 测试。
- 新增 turn-context debug payload 字段：优先改 `AgentTurnContextPayloadBuilder`。
- 新增 coding session 的重复工具调用拦截：优先改 `CodingToolCallDeduper`。
- 新增编辑工具结果识别、非代码 artifact 过滤或 modified path 提取：优先改 `CodingSessionEditResultHelper`。
- 新增 verification 结果解析、失败状态提取或重复验证 fingerprint 规则：优先改 `CodingSessionVerificationHelper`。
- 新增工具能力：走 `ToolRegistry`，不要在 agent 内直接 import 工具集合。
- 新增动态运行时提醒（post-tool / finishing / verification-failed）：在 `reminders/CodingReminderProducers.ts` 声明 producer，不要再向 CodingSessionTracker 或 AutoVerificationHelper 加新的 consumeXxxMessage 方法。详见 [agent-reminders.md](./agent-reminders.md)。
- 拆 helper：下一步可按 stream chunk handler 继续细拆，或转入其他仍偏胖的 agent/runtime helper。

## 测试锚点

- `src/test/main/agent/utils/AgentTurnHelper.test.ts`
- `src/test/main/agent/utils/AgentHistoryHelper.test.ts`
- `src/test/main/agent/utils/AgentContextHelper.test.ts`
- `src/test/main/agent/utils/AutoVerificationHelper.test.ts`
- `src/test/main/agent/ToolExecutor.test.ts`
- `src/test/main/agent/ToolExecutionPolicy.test.ts`

## 常见风险

- `AgentTurnHelper` 已基本 façade 化；继续修改时要注意不要把 stream/query/history/retry 职责带回 façade。
- `AgentHistoryHelper` 已 façade 化；继续修改 compaction 时要保持当前结构化摘要解析、tool call/result 配对和 fallback history 行为不变。
- `AgentContextHelper` 已 façade 化；继续修改时要保持 `ToolContext` 外部形状、工具可见性、workspace 授权和 browser runtime 错误语义不变。
- `CodingSessionTracker` 已拆出 tool call deduper、edit result helper 和 verification helper；继续修改时要保持 post-edit reminder、verification reminder、worker snapshot merge 和重复验证拦截语义不变。
- `AgentMemoryHelper` 已 façade 化；继续修改 coding memory 时要保持 session/project/task memory metadata、recall query、策略提示和 task hint 语义不变。
- `AgentStreamDiagnosticHelper` 已 façade 化；继续修改 raw stream 兼容时要保持 OpenAI/Anthropic/DeepSeek reasoning/text fallback 和 diagnostics 摘要语义不变。
- `AgentRunContextHelper` 已拆出 runtime prompt state、turn-context payload builder 和 dev environment prompt helper；继续修改时要避免把 runtime facts、debug payload serialization、开发环境缓存/格式化带回 façade。
- `AgentStreamConsumerHelper` 仍负责 stream chunk 顺序和 tool enqueue，改动时要保持模型 history、assistant raw event、reasoning/text delta 与 tool result 顺序不变。
- prompt、role、tool visibility 三者互相影响，新增工具要同步看角色白名单和类别映射。
- prompt 容易在角色、skill 和 runtime 段之间重复；新增规则前先判断是否属于品牌语气、角色职责、运行态事实或动态工具能力，避免多处复制。
- 稳定 prompt 不应写死工具名、插件名或参数细节；这些内容放在工具注册表、schema、动态能力地图或工具自己的描述里。
- 不要靠用户文本猜测开发者身份；内部实现解锁只能来自受控自我迭代入口传递的 developer context。
- 自动验证可能让 loop 在没有 tool call 后继续运行。

## 文档同步触发点

修改 agent loop、角色策略、prompt 组合、工具调度、history 写回、history compaction、自动验证或 coding session 规则时，同步本文档和 [../agent-role-execution.md](../agent-role-execution.md)。
