# 模型运行时

## 模块范围

- 代码目录：`src/main/model/**`
- 上游：`AgentRuntimeHelper`、`AgentModelResolver`、`TeamModelRouter`
- 下游：AI SDK provider、AirJelly gateway、第三方模型 API
- 相关测试：`src/test/main/model/**`

## 职责

- 统一模型 adapter 注册。
- 根据 provider config 创建语言模型 factory。
- 适配 OpenAI、Anthropic、Google、DeepSeek、AirJelly、OpenAI-compatible provider。
- 提供 embedding 请求能力。

## 不负责

- 不决定角色使用哪个模型。
- 不构建 prompt。
- 不处理 tool schema 和 tool call。
- 不直接依赖 renderer。

## 入口文件

- `ModelAdapter.ts`
- `ModelAdapterRegistry.ts`
- `AirJellyGatewayClient.ts`
- `AirJellyGatewaySigner.ts`
- `AirJellyGatewaySessionStore.ts`
- `AgentModelResolver.ts` 位于 `src/main/agent/**`，负责运行时模型选择。
- 各 provider adapter 文件。

## 主流程

```text
AgentRuntimeHelper / AgentModelResolver
  -> modelAdapterRegistry
  -> provider adapter
  -> AI SDK model factory
  -> streamText / generateText
```

## 扩展点

- 新增 provider：实现 `ModelAdapter`，注册到 `ModelAdapterRegistry`。
- 新增 provider 配置：同步 shared config schema、settings UI、resolver。
- 新增网关能力：优先放 adapter 或 gateway client，不写进 agent loop；签名/header 规则放 `AirJellyGatewaySigner`，session cache 读写放 `AirJellyGatewaySessionStore`。

## 测试锚点

- `src/test/main/model/ModelAdapterRegistry.test.ts`
- `src/test/main/model/AirJellyModelAdapter.test.ts`
- `src/test/shared/constants/modelCatalog.test.ts`

## 常见风险

- provider ID、model catalog、runtime config 三处不一致。
- adapter 吞掉底层错误，导致 agent retry policy 无法判断错误类型。
- 把 provider 特有逻辑泄漏到 agent 通用 loop。

## 文档同步触发点

新增 provider、模型配置、网关行为或模型选择规则时，同步本文档和相关配置文档。
