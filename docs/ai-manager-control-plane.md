# AI 管家控制平面

这套架构把“外部 AI 调试内部 AI”抽象成一个更通用的 AI Manager Control Plane。当前 Codex、Cursor、Claude Code 这类外部 AI 只是第一批管家执行者；未来内部全局 AI 管家、语音指令、后台巡检循环也走同一套协议。

## 角色边界

- `actor`：发起管理动作的一方。可以是 `external-ai`、`internal-ai`、`voice-user`、`human` 或 `system`。
- `target`：被管理对象。第一阶段落地的是 `self-iteration-task`，也就是内部开发 Agent 的某个自迭代任务。
- `directive`：管家指令。它是一条可审计的“我准备做什么”的控制回合，不直接等于工具调用。
- `capability`：管家能调用的能力目录。能力目录里包含 HTTP route、CLI 入口、MCP tool 对应关系。
- `backend`：实际执行的适配器。当前第一个 backend 是 `self-iteration`，后续可以扩展为全局系统管理、会话管理、记忆管理、插件管理等 backend。

## 稳定入口

HTTP：

```http
GET /ai-manager/manifest
GET /ai-manager/actions?workspaceRoot=<path>&limit=50
POST /ai-manager/actions
GET /ai-manager/directives?workspaceRoot=<path>&limit=50
POST /ai-manager/directives
```

CLI：

```bash
node scripts/ai-manager/manager-cli.mjs manifest --json
node scripts/ai-manager/manager-cli.mjs history --workspace-root <path> --json
node scripts/ai-manager/manager-cli.mjs action-history --workspace-root <path> --json

node scripts/ai-manager/manager-cli.mjs directive \
  --workspace-root <path> \
  --task-id <id> \
  --instruction "作为 AI 管家接管这轮内部 Agent 调试。" \
  --intent act \
  --json

node scripts/ai-manager/manager-cli.mjs action \
  --workspace-root <path> \
  --task-id <id> \
  --action probe-tool \
  --params-json '{"toolName":"read_file","args":{"path":"package.json"}}' \
  --json
```

`/ai-manager/directives` 当前会把 `target.kind=self-iteration-task` 的指令适配到 `takeover-turn`，并返回内部 AI runtime context、可用 action routes、下一步建议。外部 AI 和未来内部管家都应该先发 directive，再根据返回的 action routes 调用具体能力。

每次 directive 都会写入 `.velaros/ai-manager/directives/<directiveId>.json`，并更新 `.velaros/ai-manager/latest-directive.json`。这层账本属于 AI Manager 控制平面，不属于 self-iteration backend；页面、小聊天框、CLI、未来内部管家都应从这里读取“管家做过什么”。

`/ai-manager/actions` 是 capability 的统一执行入口。第一阶段它把 `self-iteration.*` capability 分发到现有后端能力，比如 runtime context、tool probe、append message、approval、quality、promotion 和 abort。每次 action 都写入 `.velaros/ai-manager/actions/<actionId>.json`，并更新 `.velaros/ai-manager/latest-action.json`。

## 标准闭环

1. 管家读取 `manifest`，确认当前系统暴露哪些 backend 和 capability。
2. 管家提交 `directive`，声明自己的接管意图、观察结果和下一步目标。
3. 系统生成或读取内部 AI 的 runtime context，并把 directive 写入 supervisor lane。
4. 管家通过 `/ai-manager/actions` 调用工具探针、追加消息、授权、质量验证、promotion 或 abort。
5. directive 结果写入 AI Manager 账本；页面和后续 AI 可以通过 history 复盘。
6. 每个具体 action 继续写回监督流，形成“控制平面账本 + 后端事件流”的双层审计。

## 设计约束

- 外部 AI 不直接依赖 `self-iteration` 的脚本细节；稳定入口是 AI Manager。
- self-iteration 只是第一个 backend，不是最终架构边界。
- 所有 directive 和动作都必须可审计，页面可见。
- 工具调用前优先拿 runtime context 和 tool schema，必要时先 probe。
- 配置通过 profile overlay 进入 directive，避免临时全局状态。

## 扩展方向

- `global-system` target：让内部 AI 管家管理应用设置、插件、长期任务和后台巡检。
- `session` target：让管家接管某个普通聊天会话的上下文优化、权限调整、工具验证。
- `voice-user` actor：语音入口只负责转 directive，不直接操作底层工具。
- policy engine：为不同 actor、target、capability 增加可配置权限策略和人工确认边界。
