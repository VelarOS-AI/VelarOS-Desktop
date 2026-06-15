# 模型运行时

## 模块范围

- 可独立包：`packages/model-runtime/src/**`
- Main façade：`src/main/model/Service.ts`、`src/main/model/Ipc.ts`
- Backend auxiliary request boundary：`packages/model-runtime/src/ModelRequestService.ts`
- AI SDK transport：`packages/model-runtime/src/AiSdkModelRequestTransport.ts`
- Main bridge：`src/main/agent/ModelRuntime.ts`
- 上游：`AgentRunner`、`TeamModelRouter`、memory/system 等需要模型能力的服务
- 下游：AI SDK provider、AirJelly gateway、第三方模型 API

## 职责

- 统一模型 adapter 注册。
- 根据 provider config 创建语言模型 factory。
- 适配 OpenAI、Anthropic、Google、DeepSeek、AirJelly、OpenAI-compatible provider。
- OpenAI-compatible Gateway 作为通用 provider 归入 OpenAI-compatible 适配路径，可配置任意兼容地址。
- 提供 embedding 请求能力。
- 解析 agent runtime 使用的 provider/model。
- 统一后端辅助模型请求的接口方法、prompt 组织、发送和响应收集。
- 将 AI SDK 传输适配限制在 transport 层。

## 不负责

- 不决定角色职责。
- 不构建 prompt。
- 不处理 tool schema 和 tool call。
- 不直接依赖 renderer。

## 入口文件

- `packages/model-runtime/src/AgentModelRuntime.ts`
- `packages/model-runtime/src/AgentModelResolver.ts`
- `packages/model-runtime/src/ModelAdapterRegistry.ts`
- `packages/model-runtime/src/AirJellyGatewayClient.ts`
- `packages/model-runtime/src/AirJellyGatewaySigner.ts`
- `packages/model-runtime/src/AirJellyGatewaySessionStore.ts`
- `packages/model-runtime/src/ModelRequestService.ts`：后端辅助模型请求的服务层入口。外部只能调用具体方法，例如 `translateThinkingText`、`generateGitCommitMessage`、`createChatQaMemoryDraft`、`curateMemoryDrafts`、`planSubAgentGuidanceRelay`、`requestToolAllocatorAdvice`、`summarizeContextSemantics`、`openAgentStreamTurn`、`openAgentQueryTurn`。
- `packages/model-runtime/src/AiSdkModelRequestTransport.ts`：唯一直接适配 AI SDK `generateText` / `streamText` / structured output 的传输层。
- `packages/model-runtime/src/*ModelAdapter.ts`
- `src/main/model/Service.ts`：配置校验和 IPC 调用 façade。

## 主流程

```text
AgentRunner / TeamModelRouter / MemoryService
  -> AgentModelResolver / modelAdapterRegistry        packages/model-runtime
  -> provider adapter
  -> AI SDK model factory / embedding request
  -> ModelRequestService named methods / embeddings
```

所有后端辅助模型请求（主 agent turn、子 agent query turn、语义摘要、工具分配顾问，以及 main 侧记忆提炼、记忆清洗、thinking 翻译、Git 提交标题、sub-agent guidance relay）必须经过：

```text
业务服务
  -> AgentModelResolver 解析模型
  -> packages/model-runtime/src/ModelRequestService.ts 具体接口方法
  -> packages/model-runtime/src/AiSdkModelRequestTransport.ts
  -> AI SDK generateText / streamText
  -> 原始 stream、结构化对象或完整文本返回业务服务
```

业务/runtime 模块不得调用 `requestObject`、`requestText`、`requestStreamText`、`openStream` 这类泛用 helper；这些只属于 `ModelRequestService` 内部实现。新增辅助请求时先在 `ModelRequestService` 增加一个命名方法，再由业务层调用该方法。

## 配置校验

- `ModelService.validateProviderRuntime` 是 provider 运行时校验的 main 边界；renderer 只负责收集配置并发起 IPC。
- OpenAI-compatible Gateway 使用 `http://localhost:3001/v1` 作为示例默认 Base URL，校验走通用 OpenAI-compatible `/models` 探测；用户可替换为 FreeLLMAPI、团队代理或自建兼容网关地址，API Key 可在设置里填写，也可通过 `OPENAI_COMPATIBLE_GATEWAY_API_KEY` 注入。
- `validationKind: 'custom-adapter-source'` 不能只判断 JS 源码非空，必须把 adapter source 一并传到 main，由 `modelAdapterRegistry.createLanguageModelFactory` 实际编译/初始化 factory，再探测一个模型名。
- renderer 侧 provider validation cache key 只能存轻量签名，custom adapter source 使用稳定 hash 纳入签名，避免源码变化后复用旧校验结果，也避免把源码塞进 localStorage key。
- custom adapter 仍是本地可信扩展边界，不是 OS 沙箱；后续若支持第三方远端 adapter，需要另立隔离策略。

## 测试锚点

- `src/test/main/model/ModelAdapterRegistry.test.ts`
- `src/test/main/model/AirJellyModelAdapter.test.ts`
- `src/test/main/model/ModelService.test.ts`
- `src/test/main/model/ModelRequestService.test.ts`
- `src/test/quality/BackendModelRequestBoundary.test.ts`
- `src/test/renderer/utils/modelOptions.utils.test.ts`
- `src/test/shared/constants/modelCatalog.test.ts`

## 文档同步触发点

新增 provider、模型配置、AirJelly 网关行为或模型选择规则时，同步本文档和配置/设置相关文档。
