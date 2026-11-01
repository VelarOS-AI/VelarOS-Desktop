# 供应商响应结束诊断

本改动是诊断修复，不是对历史 `other` 根因的确认，也不将 `other` 当作成功或无条件重试。

## 范围与安全边界

补丁 `patches/@velaros-ai%2Fmodel@0.10.3.patch` 针对固定的 `@velaros-ai/model@0.10.3`，只改 `AiSdkModelDriver` 拒绝未知结束状态时的错误文案及其私有白名单函数。保持成功状态集合、Responses 缺终端恢复、取消检查和重试策略不变。

错误文案包含有界诊断：`finish`、`raw`、`terminal`、`protocol`、`text`、`tools`、`usage`。这些字段随现有 `ModelTurnDelta.error.message` 传播，不依赖会在上层映射中丢失的自定义错误字段。

- finish/raw 仅输出固定枚举；缺席为 `missing`，null 为 `null`，任意未知值统一 `unrecognized`。即使未知值看起来像合法机器码，也不回显，避免凭据与诱导重试关键词泄漏。
- terminal 来源于既有终端白名单，缺席为 `missing`；protocol 只区分 `responses` 与 `other`，不回显用户配置的供应商、模型、端点。
- text/tools/usage 仅是是否已有文本、工具调用或报告用量的布尔事实，不包含正文、参数、计数或请求头。text 对 JSON 格式不代表结构化输出是否已到达。
- 不新增原始 SSE/HTTP 日志，不回显请求 ID、URL 查询、Authorization、API key、正文和任意对象。
- 本补丁仅覆盖“供应商响应未成功结束”分支；不声称修复所有已有供应商错误日志的脱敏。

未知原始结束值不会保留，因此此诊断只帮助区分协议/终端/部分输出事实，仍不能单独证明供应商根因。

## 历史证据

本会话 `12e8c4e9` 在 `2026-11-01T05:35:00.053Z` 的 model-response 审计为 rejected / MODEL_PROVIDER，约 264 秒，firstTextMs 为 null；对应 model-response-raw 为空。没有保存原始 finish reason 或 SSE 终端，因此不能断定为网络超时或引导取消。

## 回归与合并

运行：

```sh
bun test ./tests/src/main/model/providerResponseDiagnostics.test.mjs
```

测试从固定快照 tarball 解包到隔离临时目录，通过 `git apply --check` 后应用实际补丁，从包公开入口创建驱动，使用真实 OpenAI SDK 与模拟 SSE fetch。工作区 model node_modules 不被修改；临时目录在测试后清理。覆盖未知 Chat/Responses 结束、恶意 raw reason、凭据无泄漏、无自动重试、正常 stop/length 与内容过滤。文件位于标准 tests 发现范围内。

本分工不写 package.json/bun.lock，不运行 install 或 patch-commit。父任务需将补丁登记到 Bun patchedDependencies 并更新锁，在干净安装和正式打包产物验证补丁确实生效；不能只依赖本机 node_modules。Platform 固定快照及原始 tarball 身份应保持不变。本诊断本身不授权发版。
