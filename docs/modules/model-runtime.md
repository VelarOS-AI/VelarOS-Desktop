# 模型运行时

## 模块范围

- 可独立包：`packages/model-runtime/src/**`
- Main façade：`src/main/model/Service.ts`、`src/main/model/Ipc.ts`
- Main bridge：`src/main/agent/runtime/ModelRuntime.ts`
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

## 测试锚点

- `src/test/main/model/ModelAdapterRegistry.test.ts`
- `src/test/main/model/AirJellyModelAdapter.test.ts`
- `src/test/shared/constants/modelCatalog.test.ts`

## 文档同步触发点

新增 provider、模型配置、AirJelly 网关行为或模型选择规则时，同步本文档和配置/设置相关文档。

