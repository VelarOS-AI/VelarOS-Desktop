# AirJelly OpenAI 开发桥

这是一个可以随时拔掉的开发调试桥。VelarOS 里现在有一个 `AirJelly`
Provider，默认指向本机这个 OpenAI 兼容的小服务；真正的 AirJelly 登录、
Supabase token 和 Gateway 转发仍然放在外置脚本里，方便后续整体移除。

## 启动

```sh
node /Users/mac/VelarOS-Desktop/dev/airjelly-openai-gateway.mjs
```

启动后本机会监听：

```sh
http://127.0.0.1:39391/v1
```

在 VelarOS 的 Settings > AI Model 里这样填：

- Provider: `AirJelly`
- Base URL: `http://127.0.0.1:39391/v1`
- API Key: 选择 `AirJelly` 时会自动填入 `airjelly-dev`；清空也可以验证
- Model: 填 OpenRouter 模型 ID，比如 `~anthropic/claude-sonnet-latest`,
  `~openai/gpt-latest`, `~google/gemini-pro-latest`,
  `deepseek/deepseek-v4-pro`, `x-ai/grok-4.20`, `openrouter/auto`

## 模型选择

VelarOS 现在有一个独立的 `AirJelly` Provider。它使用 OpenRouter 兼容的聊天
请求格式，模型 ID 会原样发给本机 AirJelly 开发桥，再由开发桥带着 AirJelly
Supabase 登录态转发到 AirJelly Gateway。

本机开发桥的 `/v1/models` 返回的是开发用候选清单；VelarOS 内置的
`OpenRouter` 和 `AirJelly` 模型下拉使用同一批常用强模型。

带 `~` 的模型是 OpenRouter 的“最新别名”，会自动指向该系列当前最新模型，适合
尝鲜；固定版本 ID 更适合做稳定调试和复现问题。

常用强模型候选：

- 自动路由: `openrouter/auto`
- Claude: `~anthropic/claude-opus-latest`,
  `~anthropic/claude-sonnet-latest`, `~anthropic/claude-haiku-latest`,
  `anthropic/claude-opus-4.7`, `anthropic/claude-opus-4.6`,
  `anthropic/claude-opus-4.6-fast`, `anthropic/claude-sonnet-4.6`,
  `anthropic/claude-opus-4.5`, `anthropic/claude-sonnet-4.5`
- OpenAI GPT/o 系列: `~openai/gpt-latest`, `~openai/gpt-mini-latest`,
  `openai/gpt-5.5-pro`, `openai/gpt-5.5`, `openai/gpt-5.4-pro`,
  `openai/gpt-5.4`, `openai/gpt-5.4-mini`, `openai/gpt-5.3-codex`,
  `openai/gpt-5.3-chat`, `openai/o3-pro`, `openai/o3`,
  `openai/o4-mini-high`
- Gemini: `~google/gemini-pro-latest`, `~google/gemini-flash-latest`,
  `google/gemini-3.1-pro-preview`,
  `google/gemini-3.1-pro-preview-customtools`,
  `google/gemini-3.1-flash-lite-preview`, `google/gemini-3-flash-preview`,
  `google/gemini-2.5-pro`, `google/gemini-2.5-flash`
- DeepSeek: `deepseek/deepseek-v4-pro`, `deepseek/deepseek-v4-flash`,
  `deepseek/deepseek-v3.2-speciale`, `deepseek/deepseek-v3.2`,
  `deepseek/deepseek-r1-0528`, `deepseek/deepseek-r1`
- xAI Grok: `x-ai/grok-4.20-multi-agent`, `x-ai/grok-4.20`,
  `x-ai/grok-4.1-fast`, `x-ai/grok-code-fast-1`, `x-ai/grok-4`
- Qwen: `qwen/qwen3.6-max-preview`, `qwen/qwen3.6-plus`,
  `qwen/qwen3.5-plus-20260420`, `qwen/qwen3-max-thinking`,
  `qwen/qwen3-coder-next`, `qwen/qwen3.6-flash`
- Kimi/Moonshot: `~moonshotai/kimi-latest`, `moonshotai/kimi-k2.6`,
  `moonshotai/kimi-k2.5`, `moonshotai/kimi-k2-thinking`
- GLM/Z.ai: `z-ai/glm-5.1`, `z-ai/glm-5-turbo`, `z-ai/glm-5`,
  `z-ai/glm-4.6`
- Mistral: `mistralai/mistral-large-2512`,
  `mistralai/mistral-medium-3.1`, `mistralai/codestral-2508`,
  `mistralai/devstral-2512`, `mistralai/mistral-small-2603`
- Llama/Meta: `meta-llama/llama-4-maverick`,
  `meta-llama/llama-4-scout`, `meta-llama/llama-3.3-70b-instruct`
- MiniMax: `minimax/minimax-m2.7`, `minimax/minimax-m2.5`,
  `minimax/minimax-m1`
- Perplexity/Sonar: `perplexity/sonar-pro-search`,
  `perplexity/sonar-reasoning-pro`, `perplexity/sonar-deep-research`
- Amazon Nova: `amazon/nova-premier-v1`, `amazon/nova-pro-v1`,
  `amazon/nova-2-lite-v1`
- 其他: `cohere/command-a`, `ai21/jamba-large-1.7`

实际能不能调用成功，取决于 AirJelly 远端 Gateway 使用的 OpenRouter key 是否有
对应模型权限、余额和地区可用性。

## 登录

脚本会先尝试复用本机 AirJelly 的登录态。如果没有可用 token，点击 Settings
里的验证按钮或第一次真实模型请求都会打开 Google OAuth，脚本在本机处理回调，
不需要把 token 粘到 VelarOS 里。

也可以在启动 VelarOS 前先登录：

```sh
node /Users/mac/VelarOS-Desktop/dev/airjelly-openai-gateway.mjs --login
```

开发桥已内置 AirJelly 生产 Gateway URL 和 Supabase OAuth 所需的客户端配置。仍然
可以用下面这些文件覆盖默认值：

```sh
/Users/mac/Airjelly/.env
/Users/mac/Airjelly/server/.env
/Users/mac/VelarOS-Desktop/.env.local
```

开发桥的登录缓存放在仓库外：

```sh
~/Library/Application Support/VelarOS-Desktop/airjelly-dev-session.json
```

## 可选环境变量

```sh
export AIRJELLY_GATEWAY_URL=http://localhost:3100
export AIRJELLY_UPSTREAM_PROVIDER=openrouter
export AIRJELLY_DEV_PORT=39391
export AIRJELLY_LOGIN_PORT=19877
```

默认情况下，本机开发桥已经内嵌了 AirJelly 客户端的 Gateway 签名逻辑和混淆常量，
不需要手动找 Railway 变量，也不依赖 `/Users/mac/Airjelly` 源码目录。

如果你想显式覆盖签名 secret，也可以提供 Gateway 服务端使用的同一个十六进制
HMAC secret：

```sh
export AIRJELLY_HMAC_SECRET_HEX='<GATEWAY_HMAC_SECRET>'
```

也可以把它写到 `/Users/mac/VelarOS-Desktop/.env.local` 里：

```sh
AIRJELLY_HMAC_SECRET_HEX=<GATEWAY_HMAC_SECRET>
```

如果真实模型请求返回 `AIRJELLY_SIGNATURE_REQUIRED` 或 AirJelly Gateway 返回
`{"code":"FORBIDDEN"}`，通常就是这个 secret 没有配置，或者配置值和 Railway
部署上的 `GATEWAY_HMAC_SECRET` 不一致。先重启本机开发桥；如果仍然失败，再用上面
的环境变量覆盖。设置后重启本机开发桥，再点 Settings 里的验证按钮。

## 移除

停止这个 `node` 进程，然后把 VelarOS 的 Base URL/API Key 改回正常 Provider
即可。这个桥没有写进主系统，后续也可以直接删掉
`/Users/mac/VelarOS-Desktop/dev/airjelly-openai-gateway.mjs` 和这份文档。
