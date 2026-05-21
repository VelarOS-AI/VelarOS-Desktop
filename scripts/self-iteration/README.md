# Self Iteration Scripts

这组脚本是“外部 AI 监督 VelarOS 内部 AI”的本地控制面。不要把所有逻辑继续堆进单个入口文件，新增能力按下面边界放置。

## 入口职责

| 文件 | 职责 |
| --- | --- |
| `task-client.mjs` | 人类 / 外部 AI CLI 入口：提交任务、观察、repair、追加消息、授权、质量验证、promotion 控制。 |
| `task-tools.mjs` | MCP 风格工具目录和工具调用适配层：把稳定工具名映射到 `task-client` 能力。 |
| `task-server.mjs` | 独立 HTTP artifact gateway：无 app 主进程时生成 plan / dispatch / run / status。 |
| `task-gateway.mjs` | artifact 写入、计划、dispatch prompt 和本地任务状态组装。 |
| `task-schema.mjs` | 外部 AI 可读的 request / status / tool / supervisor schema。 |
| `ai-local-cli.mjs` | 外部 AI 专用本地 CLI 协议入口；不经 `package.json` scripts，不要求 app HTTP gateway。 |
| `workspace-tool-smoke.mjs` | 源码模式验证核心 workspace 工具链：status / list / read / search / symbols / resolve / evidence / prepare / diff / validate / apply / rollback / batch。 |

## 共享层

`lib/` 只放无业务状态的基础设施：

- `client-options.mjs`：CLI / MCP 共用的 gateway、profile、poll、quality、supervisor option 默认值与校验。
- `arg-parser.mjs`：CLI flag 声明式解析；新增参数时补 flag spec，不在入口里追加 `else if` 链。
- `http-json.mjs`：JSON HTTP client/server 小工具、body 限制和 child JSON 解析。
- `runtime-utils.mjs`：JSON 文件读取、object 校验、`toOptional` 和 undefined 字段清理。

后续新增命令时，优先复用 `client-options.mjs`，不要在 `task-tools.mjs` 重新拼一份 options；新增 MCP 工具时，优先补 `ToolNames`、`CommandByToolName` 和 `ToolCallHandlers` 三处映射；新增 HTTP route 时补 `task-server.mjs` 的 `Routes` 表，不在 `handleRequest` 里追加 pathname 判断。

## 外部 AI 本地协议

`package.json` scripts 只作为人类快捷入口。外部 AI 不要通过 `bun run self-iteration:*` 调工具，而是直接调用本地协议入口：

```bash
bun scripts/self-iteration/ai-local-cli.mjs workspace-tools list --json

bun scripts/self-iteration/ai-local-cli.mjs workspace-tools call \
  --workspace-root /path/to/project \
  --tool velaros_workspace_read \
  --args-file input.json \
  --json

bun scripts/self-iteration/ai-local-cli.mjs workspace-tools workflow \
  --workspace-root /path/to/project \
  --steps-file workflow.json \
  --json
```

`call` 每次都是一次独立本地进程，适合无状态工具或单步探测；`prepare_edit` 返回的 transactionId 不能跨 `call` 进程复用。需要 `read -> prepare_edit -> diff -> validate -> apply_edit` 这种依赖 transactionId 的链路时必须用 `workflow`，它会在同一个进程里保留 workspace kernel 状态。步骤参数里可以用 `$steps.<stepId>.<path>` 引用前面步骤的输出，例如 `$steps.prepare.transactionId`。

本地协议默认输出紧凑 JSON：`read` 不重复输出 `snapshot.content`，`prepare_edit` 不回传完整 old/new 文件正文，只保留 transactionId、diff、风险和必要元数据。外部 AI 需要调试原始 payload 时再加 `--full-output`。

`velaros_workspace_search` 默认使用源码模式内核和本机 `rg`，但不会替项目写死排除目录。外部 AI 应按任务选择 `excludePresets`（`vcs`、`dependencies`、`build-output`、`test-artifacts`、`common-source-noise`）或直接传 `exclude` glob；`coverage` 通常是测试覆盖率报告目录，只有不分析覆盖率时才排除。

外部 AI 在让内部 AI 执行任务前，也可以先用源码 smoke 验证核心 workspace 工具是否能真实跑通：

```bash
bun scripts/self-iteration/ai-local-cli.mjs workspace-tools smoke --json

bun scripts/self-iteration/ai-local-cli.mjs workspace-tools stress --json
```

这条链路不构建产物，直接加载源码包，适合 Codex / Cursor / Claude Code / Velaros supervisor 在修工具、调 prompt、排查内部 Agent 卡点前先跑一遍。app gateway 启动后，再用 `velaros_self_iteration_runtime_context` 获取内部模型最近一次真实 turn context（没有现场时会用同一套 prompt/tool builder 合成一轮 synthetic context），再用 `velaros_self_iteration_probe_tool` 对指定会话、插件 profile、权限 profile 做真实主进程 probe。

`workspace-tools smoke` 会输出 `toolCoverage` 与 `editOperationSummary`，明确列出模型可见 workspace 工具是否全部覆盖、哪些缺失，以及编辑 operation 是否全部覆盖。`editOperationCoverage` 会逐项跑通内置编辑方式：`replace_text`、`delete_text`、`insert_text`、`insert_text_at_anchor`、`append_text`、`prepend_text`、`create_file`、`delete_file`、`rename_file`、`replace_symbol`、`insert_before_symbol`、`insert_after_symbol`、`add_import`、`remove_import`、`json_patch`。`custom` 是 adapter/strategy 扩展点，不是默认内置编辑方式；smoke 会确认它在未注册扩展时返回 unsupported。

`workspace-tools stress` 用临时项目测试压力与失败边界：大文件有界读取、大文件搜索截断、风险路径预检、模糊/缺失 oldText、缺少 target 的编辑、过期 revision、可重放同文件并发、超 changed-lines / changed-files 限制、高风险 diff 元数据、工作区内部路径写入、新建文件 git 可见性、二进制读取和无效 JSON patch。工作区一旦授权开放，内部不再区分 low/high 风险权限；`risk` 只作为模型自我审查和外部监督分析的信号。删除、重命名和大块编辑都是正常 workspace 操作，不单独触发预检；对 `.env`、`.git`、`node_modules`、`dist`、`coverage`、覆盖已有文件、custom 扩展操作、宽范围搜索等情况，工具会先返回 `status:"needs_model_confirmation"`，不执行；模型可以缩小范围、补 `excludePresets/exclude`，或确认必要后用 `confirmRisk:true` 重试。若工作区是 git 仓库，`apply_edit` 会对新建文件执行 `git add --intent-to-add`，让外部 AI 和页面能在 git diff/status 中看见新文件，但不会偷偷暂存文件内容。报告里的 `passed-expected-failure` 表示工具按预期拒绝了不精准输入、版本冲突或超过工具稳定性边界的行为。

自迭代任务的 `executionProfile` 支持与聊天页一致的 `orchestratorMode:"on"`。外部 AI 若希望使用“Solo 入口 + 代码编排管线”，传 `agentMode:"solo", orchestratorMode:"on"`；若希望进入完整 Team 模式，传 `agentMode:"team"`。CLI 可用 `--agent-mode solo --orchestrator-mode on` 临时覆盖下一次 submit/repair。

外部 AI 排查内部 Agent 时的推荐顺序：

```bash
node scripts/self-iteration/task-client.mjs takeover-turn \
  --workspace-root <path> \
  --task-id <id> \
  --instruction "我作为外部 AI 接管下一轮调试：先复盘内部上下文，再验证 workspace 搜索工具。" \
  --intent act \
  --agent-mode solo \
  --orchestrator-mode on \
  --json

node scripts/self-iteration/task-client.mjs runtime-context \
  --workspace-root <path> \
  --task-id <id> \
  --message "站在内部 AI 视角分析当前卡点" \
  --agent-mode solo \
  --orchestrator-mode on \
  --json

node scripts/self-iteration/task-client.mjs probe-tool \
  --workspace-root <path> \
  --task-id <id> \
  --tool velaros_workspace_search \
  --args-json '{"query":"TODO","excludePresets":["vcs","dependencies"]}' \
  --json
```

`takeover-turn` 是外部 AI 接管协议的入口：它先记录一条“外部 AI 自己给自己的指令”，再返回内部 AI 实际/合成运行时上下文、可见工具、可用控制入口和接管协议。页面 supervisor lane 会显示这次接管意图。外部 AI 随后用返回的 `actionRoutes` 调 `probe-tool`、`append-message`、`provide-approval`、`run-quality`、`promotion` 或 `abort`，每一步继续写入监督流。

`runtime-context` 返回模型实际/合成看到的 system prompt、prompt segments、消息历史、可见工具清单和可选工具 JSON schema；`probe-tool` 使用同一个主进程 ToolRegistry 和会话 profile 真实执行工具。它们都服务于 takeover-turn：外部 AI 不再只旁观内部 AI，而是能按“观察 -> 自我指令 -> 工具试跑 -> 追加/中断/验证 -> 记录回合”的闭环完全接管调试与开发流程。
