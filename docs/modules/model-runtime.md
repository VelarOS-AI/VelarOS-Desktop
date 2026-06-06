# 模型运行时

## 模块范围

- 可独立包：`packages/model-runtime/src/**`
- Main façade：`src/main/model/Service.ts`、`src/main/model/Ipc.ts`
- Main bridge：`src/main/agent/ModelRuntime.ts`
- 上游：`AgentRunner`、`TeamModelRouter`、memory/system 等需要模型能力的服务
- 下游：AI SDK provider、AirJelly gateway、第三方模型 API

## 职责

- 统一模型 adapter 注册。
- 根据 provider config 创建语言模型 factory。
- 适配 OpenAI、Anthropic、Google、DeepSeek、AirJelly、OpenAI-compatible provider。
- 提供 embedding 请求能力。
- 解析 agent runtime 使用的 provider/model。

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
- `packages/model-runtime/src/*ModelAdapter.ts`
- `src/main/model/Service.ts`：配置校验和 IPC 调用 façade。

## 主流程

```text
AgentRunner / TeamModelRouter / MemoryService
  -> AgentModelResolver / modelAdapterRegistry        packages/model-runtime
  -> provider adapter
  -> AI SDK model factory / embedding request
  -> streamText / generateText / embeddings
```

## 配置校验

- `ModelService.validateProviderRuntime` 是 provider 运行时校验的 main 边界；renderer 只负责收集配置并发起 IPC。
- `validationKind: 'custom-adapter-source'` 不能只判断 JS 源码非空，必须把 adapter source 一并传到 main，由 `modelAdapterRegistry.createLanguageModelFactory` 实际编译/初始化 factory，再探测一个模型名。
- renderer 侧 provider validation cache key 只能存轻量签名，custom adapter source 使用稳定 hash 纳入签名，避免源码变化后复用旧校验结果，也避免把源码塞进 localStorage key。
- custom adapter 仍是本地可信扩展边界，不是 OS 沙箱；后续若支持第三方远端 adapter，需要另立隔离策略。

## 测试锚点

- `src/test/main/model/ModelAdapterRegistry.test.ts`
- `src/test/main/model/AirJellyModelAdapter.test.ts`
- `src/test/main/model/ModelService.test.ts`
- `src/test/renderer/utils/modelOptions.utils.test.ts`
- `src/test/shared/constants/modelCatalog.test.ts`

## 文档同步触发点

新增 provider、模型配置、AirJelly 网关行为或模型选择规则时，同步本文档和配置/设置相关文档。
