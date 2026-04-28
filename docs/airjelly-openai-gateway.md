# AirJelly 线上 Gateway 接入

VelarOS 的 `AirJelly` Provider 现在按 AirJelly Desktop 的线上流程调用 Gateway：

1. 访问 `/api/ai/agent-model`，由 AirJelly 服务端决定真实 provider 和 model。
2. 根据服务端返回的 provider 调用对应 Gateway 路由：
   - OpenAI/OpenRouter/DeepSeek 等 OpenAI 兼容 provider: `/proxy/{provider}`
   - Anthropic: `/proxy/anthropic/v1`
   - Google/Vertex: `/proxy/google/v1beta` 或 `/proxy/vertex/v1beta`
   - Bedrock: `/bridge/bedrock/v1`
3. 每次请求自动补 Supabase JWT 和 AirJelly `X-AirJelly-*` 签名头。

## 默认配置

- Provider: `AirJelly`
- Base URL: `https://airjelly-server-production.up.railway.app`
- API Key: 占位值 `airjelly-dev`，真实鉴权使用 Supabase JWT
- Model: `openrouter/auto`，实际模型以后端 `/api/ai/agent-model` 返回为准

如果本地旧配置还保留 `http://127.0.0.1:39391/v1` 或
`http://localhost:39391/v1`，运行时会自动切回线上 Gateway。

## 登录

AirJelly 请求会先复用 VelarOS 本地缓存的 AirJelly session，再尝试读取本机
AirJelly 的 `supabase-auth.json`。token 过期时会自动 refresh；没有可用 session
时，首次真实请求或手动验证会打开 Google OAuth。

登录缓存保存在应用数据目录，仓库里不会保存 token。

## 可选环境变量

```sh
export AIRJELLY_GATEWAY_URL=https://airjelly-server-production.up.railway.app
export AIRJELLY_SUPABASE_URL=https://cmxoaabrzxxchikydykw.supabase.co
export AIRJELLY_SUPABASE_ANON_KEY=...
export AIRJELLY_LOGIN_PORT=19877
export AIRJELLY_DEV_SESSION_CACHE=/path/to/airjelly-session.json
export AIRJELLY_AUTH_STORAGE_PATH=/path/to/supabase-auth.json
```

正常开发不需要设置这些变量。

## 旧本机桥

`dev/airjelly-openai-gateway.mjs` 仍保留为独立排查工具，但 VelarOS 的 AirJelly
Provider 已经不依赖它。
