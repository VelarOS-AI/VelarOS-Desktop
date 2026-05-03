# AirJelly 线上 Gateway 接入

VelarOS 的 `AirJelly` Provider 现在按 AirJelly Desktop 的线上流程调用 Gateway：

1. 访问 `/api/ai/agent-model`，由 AirJelly 服务端决定真实 provider 和 model。
2. 根据服务端返回的 provider 调用对应 Gateway 路由：
   - OpenAI/OpenRouter/DeepSeek 等 OpenAI 兼容 provider: `/proxy/{provider}`
   - Anthropic: `/proxy/anthropic/v1`
   - Google/Vertex: `/proxy/google/v1beta` 或 `/proxy/vertex/v1beta`
   - Bedrock: `/bridge/bedrock/v1`
3. 每次请求自动补 Supabase JWT 和 AirJelly `X-AirJelly-*` 签名头。

记忆和知识库的向量化也走同一套线上 Gateway：

1. 向量模型留空时，先读 `/api/ai/embedding-info` 获取 AirJelly 服务端默认模型。
2. 向量请求发往 `/api/ai/embedding`，批量文本使用 `{ "texts": [...] }`。
3. 选择 AirJelly 作为向量供应商时，VelarOS 不传本地向量模型覆盖值，始终使用服务端返回的模型。

## 默认配置

- Provider: `AirJelly`
- Base URL: `https://airjelly-server-production.up.railway.app`
- API Key: 占位值 `airjelly-dev`，真实鉴权使用 Supabase JWT
- Model: `openrouter/auto`，实际模型以后端 `/api/ai/agent-model` 返回为准
- Embedding Model: 选择 AirJelly 时使用 `/api/ai/embedding-info` 返回值

## 登录

AirJelly 请求会先复用 VelarOS 本地缓存的 AirJelly session，再尝试读取本机
AirJelly 的 `supabase-auth.json`。token 过期时会自动 refresh。

登录缓存保存在应用数据目录，仓库里不会保存 token。

## 固定运行配置

AirJelly Gateway、Supabase 项目、登录端口、VelarOS session 缓存路径和
AirJelly Desktop auth storage 路径都在 `AirJellyGatewayClient.ts` 中固定配置，
不再从环境变量覆盖。
