# 模型运行时

## 模块范围

> 包位置提醒：`@velaros-ai/model` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/model`）；
> 下文 `packages/model/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- Platform 包：`packages/model/src/**`
- Main façade：`src/main/model/Service.ts`、`src/main/model/Ipc.ts`
- 通用请求边界：`packages/model/src/ModelRequestClient.ts`；构造与 DI 兼容别名：`ModelRequestService.ts`
- AI SDK transport：`packages/model/src/AiSdkModelRequestTransport.ts`
- Main composition：`src/main/bootstrap/Bootstrap.ts` 创建 `ModelRuntimeComposition`，`src/main/execution/Runtime.ts` 注入 agent runtime
- 上游：`AgentRunner`、`TeamModelRouter`、memory/system 等需要模型能力的服务
- 下游：AI SDK provider、注入式 provider script、第三方模型 API

## 职责

- 统一模型 adapter 注册。
- 根据 provider config 创建语言模型 factory。
- 适配 OpenAI、Anthropic、Google、DeepSeek、OpenAI-compatible 和脚本注入 provider。
- OpenAI-compatible Gateway 作为通用 provider 归入 OpenAI-compatible 适配路径，可配置任意兼容地址。
- 提供 embedding 请求能力。
- 解析 agent runtime 使用的 provider/model。
- 统一 text / object / stream 请求接口、请求策略、发送和响应收集；场景 prompt 由产品 owner 组织。
- 将 AI SDK 传输适配限制在 transport 层。

## 不负责

- 不决定角色职责。
- 不构建 prompt。
- 不处理 tool schema 和 tool call。
- 不直接依赖 renderer。

## 入口文件

- `packages/model/src/AgentModelRuntime.ts`
- `packages/model/src/AgentModelResolver.ts`
- `packages/model/src/ModelAdapterRegistry.ts`
- `packages/model/src/ProviderScriptRegistry.ts`
- `packages/model/src/ModelRequestClient.ts`：通用请求入口，提供 `generateText`、`generateObject`、`streamText`、`collectTextStream`。
- `packages/model/src/ModelRequestService.ts`：deprecated 的构造与类型兼容别名，具有同一组通用请求方法。
- `packages/model/src/AiSdkModelRequestTransport.ts`：唯一直接适配 AI SDK `generateText` / `streamText` / structured output 的传输层。
- `packages/model/src/*ModelAdapter.ts`
- `src/main/model/Service.ts`：配置校验和 IPC 调用 façade。

## 主流程

```text
场景 owner 读取产品配置
  -> AgentModelResolver / modelAdapterRegistry 解析 provider 与 model
  -> owner 组织 endpoint、prompt、schema、超时与回退
  -> ModelRequestClient.generateText / generateObject / streamText / collectTextStream
  -> ModelRequestTransport（默认 AiSdkModelRequestTransport）
  -> 模型响应交回场景 owner
```

场景职责沿已有产品模块维护：

- `src/main/chat/ChatAuxiliaryModelTasks.ts`：思考翻译、会话交接简报、聊天建议；语言、建议阶段、记忆 scope 与输出 schema 在同一 owner。
- `src/main/agent/SubAgentGuidanceRelayService.ts`：引导 relay 的模型请求和输出校验。
- `src/main/agent/context/ContextDistillerWiring.ts`：上下文蒸馏模型选择与摘要请求。
- `src/main/chat/PureChatExecutionService.ts`：纯聊 prompt 和流式事件投影。
- `src/mods/scheduled-tasks/main/runtime/ScheduleRuleGenerator.ts`：自然语言调度规则与 RRULE 回环验证。
- `src/mods/scheduled-tasks/main/runtime/ScheduledTaskLedgerSummarizer.ts`：任务账本 prompt 和输出解析。
- `src/mods/project/main/project/ProjectGitMessage.ts`：Git 提交标题请求与本地回退。
- Workbench 的 `src/main/workspace/language/WorkbenchInlineCompletion.ts`：行内补全请求、长度上限与输出清洗。

新增场景在对应 owner 组合通用请求，不扩展 Model 的产品方法。纯聊与账本将请求策略直接交给
`ModelRequestClient` 统一应用，显式请求值优先。Agent 主循环通过 Agent 自有的
`AgentModelRequestPort` 发起工具回合；它的执行语义仍归 Agent，Model 提供解析和传输机制。

## 配置校验

- `ModelService.validateProviderRuntime` 是 provider 运行时校验的 main 边界；renderer 只负责收集配置并发起 IPC。
- OpenAI-compatible Gateway 使用 `http://localhost:3001/v1` 作为示例默认 Base URL，校验走通用 OpenAI-compatible `/models` 探测；用户可替换为团队代理或自建兼容网关地址，API Key 可在设置里填写，也可通过 `OPENAI_COMPATIBLE_GATEWAY_API_KEY` 注入。
- `validationKind: 'custom-adapter-source'` 不能只判断 JS 源码非空，必须把 adapter source 一并传到 main，由 `modelAdapterRegistry.createLanguageModelFactory` 实际编译/初始化 factory，再探测一个模型名。
- renderer 侧 provider validation cache key 只能存轻量签名，custom adapter source 使用稳定 hash 纳入签名，避免源码变化后复用旧校验结果，也避免把源码塞进 localStorage key。
- custom adapter 仍是本地可信扩展边界，不是 OS 沙箱；后续若支持第三方远端 adapter，需要另立隔离策略。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 文档同步触发点

新增 provider、模型配置、provider script 能力或模型选择规则时，同步本文档和配置/设置相关文档。
