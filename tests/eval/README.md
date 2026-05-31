# Agent Eval（tests/eval）

App 级跨切的 Agent 评估 harness。分两层：

| 层 | 内部命令 | 何时跑 | 成本 | 是否阻塞 |
| --- | --- | --- | --- | --- |
| `mock`（确定性回放） | `bun run scripts:run test:eval:mock` | 每个 PR | 免费 | 阻塞 |
| `real`（真模型） | `bun run scripts:run eval:real` | nightly，人工触发 | 付费 | 非阻塞（仅趋势/报告） |

> 这些命令不在 `package.json`（不给人直接敲），藏在 `scripts/package-scripts/full-root-scripts.mjs`，经
> `scripts:run` 或本地控制台 `bun run quality:console` 调用。

## 目录

```
tests/eval/
├─ support/          harness 实现（与 model-runtime 解耦的最小 provider 抽象）
│  ├─ types.ts       公共类型
│  ├─ approval.ts    人工同意闸门（deny-by-default）
│  ├─ budget.ts      预算记账与硬刹车
│  ├─ provider.ts    MockProvider + 真实 provider 解析（默认 AirJelly，当前 fail-closed seam）
│  ├─ io.ts          manifest / cassette 读写
│  ├─ runner.ts      闸门编排 + 评分
│  └─ index.ts       barrel
├─ manifests/        eval 用例 + 预算（golden set）
├─ cassettes/        录制的确定性响应（供 mock 回放）
├─ mock/             bun:test 形式的确定性 eval（PR 阻塞）
└─ cli.ts            真模型 eval 入口（--dry-run / --real）
```

## 安全模型（最重要）

真模型路径是 **deny-by-default**，任何一道闸门失败都只会「不跑、不花钱」：

1. **人工同意**（`support/approval.ts`）
   - 免费 provider / dry-run：永远放行。
   - 付费 real 跑：必须 `VELAROS_EVAL_ENABLED=true`；CI 下还需受保护 Environment 注入
     `VELAROS_EVAL_APPROVED=true`；本地需显式 `--i-understand-this-costs-money`。
2. **预算硬护栏**（`support/budget.ts`）
   - `maxCases` / `maxOutputTokensPerCase` / `maxTotalTokens` / `maxWallClockMs`，
     每次请求前刹车，越界立即 `EvalBudgetError` 中止后续请求。
3. **强制 dry-run 估算**：`scripts:run eval:dry-run` 只解析 provider、数用例、估算最大花费，绝不调用模型。
4. **账号级终极兜底**：在 AirJelly 网关侧为 eval 专用账号设独立额度上限（代码之外）。

## 密钥归属（AirJelly 模式）

harness **不持有裸 LLM key**。AirJelly 走签名网关，底层 provider key 在网关侧。
唯一需要保管的秘密是 eval 专用账号的 refresh token（`VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN`）。

无头 real eval 通过 `@velaros/model-runtime` 的 `AirJellyGatewayClient.configureHeadlessSession()` 注入 refresh token（C3）：

- **不会**把 eval token 写入桌面端 `airjelly-session.json`
- **不会**回落到交互式 Google OAuth
- refresh 失败时返回 `infra-error`，不花钱

可选环境变量：

| 变量 | 说明 |
| --- | --- |
| `VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN` | eval 专用 AirJelly refresh token（必填） |
| `VELAROS_EVAL_AIRJELLY_GATEWAY_URL` | Gateway 地址，默认线上 Gateway |
| `VELAROS_EVAL_AIRJELLY_TIER` | 模型 tier，默认 `auto` |

## 录制 cassette

`VELAROS_EVAL_RECORD=true bun run scripts:run eval:real --i-understand-this-costs-money`
会把真实响应写回 `cassettes/<manifest>.cassette.json`，随后 mock 层即可零成本回放。
