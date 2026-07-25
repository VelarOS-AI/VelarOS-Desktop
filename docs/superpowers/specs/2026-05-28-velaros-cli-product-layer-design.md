# VelarOS CLI Product Layer Design

## Goal

把 VelarOS 的命令行能力正规化为内置产品面：提供一个统一 `velaros` 总入口，并让各工具包拥有自己的可发布 CLI，而不是继续把主要能力暴露在 `scripts/` 或 “external AI local protocol” 脚本里。

## Current Context

- `@velaros-ai/workspace` 已经有正式 `velaros-workspace` bin、CLI runner、稳定 JSON envelope 和测试。
- `@velaros-ai/system-tools`、`@velaros-ai/browser-tools`、`@velaros-ai/office-tools`、`@velaros/memory-knowledge` 已经有工具集合，但没有 package-level CLI。
- 旧的 `scripts/dev-workbench/*`、`scripts/agent/*` 和 `scripts/ai-manager/*` 入口是临时脚本形态，不再作为正式 CLI 层保留。
- `scripts/package-scripts/*` 当前用于根 package scripts 的说明和运行，不应继续作为用户和外部系统的主入口。

## Chosen Approach

采用“总 CLI 门面 + 各包 CLI 子面”的结构。

新增 `@velaros-ai/cli` 包，暴露 `velaros` bin。各能力包补自己的 CLI runner 和 bin，`velaros` 负责统一路由和体验：

- `velaros workspace ...` 委托 `@velaros-ai/workspace`。
- `velaros system ...` 委托 `@velaros-ai/system-tools`。
- `velaros browser ...` 委托 `@velaros-ai/browser-tools`。
- `velaros office ...` 委托 `@velaros-ai/office-tools`。
- `velaros memory ...` 委托 `@velaros/memory-knowledge`。
- `velaros quality ...` 正规承接现有质量入口。
- `velaros agent ...` 作为内置 Agent CLI 门面提供 manifest 与 artifact status；`dev-workbench` 与 `ai-manager` 语义不再作为公开 CLI 命名。

## Architecture

### CLI Runner Contract

每个 CLI 包导出同样形态：

```ts
export interface RunCliOptions {
  cwd?: string
}

export interface CliRunResult {
  envelope: CliSuccessEnvelope | CliErrorEnvelope
  text: string
  exitCode: number
}

export function runXxxCli(argv: string[], options?: RunCliOptions): Promise<CliRunResult>
export function main(argv?: string[], cwd?: string): Promise<CliRunResult>
```

`main()` 只处理 stdout/stderr 和 `process.exitCode`；业务逻辑全部在 `runXxxCli()`，便于测试和总入口委托。

### Package CLIs

第一批补齐：

- `@velaros-ai/system-tools`: `velaros-system`
- `@velaros-ai/browser-tools`: `velaros-browser`
- `@velaros-ai/office-tools`: `velaros-office`
- `@velaros/memory-knowledge`: `velaros-memory`

每个工具包至少支持：

- `help`
- `tools list`
- `tools call <toolName> --args-json <json>|--args-file <file>|--input <file>`
- `tools workflow --steps-json <json>|--steps-file <file>`

这些命令复用包内已有 tool collection。需要宿主注入能力的工具，在纯本地 CLI 中返回清晰的 `HOST_CAPABILITY_REQUIRED` 错误，而不是伪造 Desktop/Electron 环境。

### Unified `velaros` CLI

新增 `packages/cli`：

- `velaros help` 展示正式命令族。
- `velaros <namespace> ...` 动态委托到对应 package runner。
- `velaros agent ...` 不再桥接旧 task schema/client/tools/server 脚本；当前内置 `manifest` 与 `status`，后续能力直接在 package CLI 中演进。
- `velaros quality ...` 包装现有 quality select/run/status/report/explain 能力，逐步替代 root scripts 里的质量入口。

总入口不直接依赖 Electron main、renderer、Desktop IPC 或模型 provider。需要 live app 的能力通过明确错误和帮助文本提示连接方式。

## Data Flow

普通工具调用：

```text
user/shell
  -> velaros <namespace> tools call ...
  -> @velaros-ai/cli namespace router
  -> package runXxxCli()
  -> package tool collection
  -> CliRunResult
```

独立包调用：

```text
user/shell
  -> velaros-system tools call ...
  -> @velaros-ai/system-tools runSystemToolsCli()
  -> system tool collection
```

workspace 保留现状：

```text
velaros workspace ...
  -> @velaros-ai/workspace runWorkspaceCli()
```

## Output And Error Protocol

所有正式 CLI 遵守同一输出协议：

- 默认输出面向人类。
- `--json` 输出稳定 envelope。
- tools 命令默认 JSON，方便机器消费。
- 成功 exit code 为 `0`。
- 参数错误、未知命令、未知工具为 `2`。
- 运行失败为 `1`。

JSON envelope：

```json
{
  "schemaVersion": 1,
  "kind": "velaros.cli.<namespace>.<command>",
  "status": "ok",
  "workspaceRoot": "/path/when-applicable",
  "durationMs": 12,
  "result": {}
}
```

错误 envelope：

```json
{
  "schemaVersion": 1,
  "kind": "velaros.cli.error",
  "status": "error",
  "error": {
    "code": "UNKNOWN_COMMAND",
    "message": "Unknown command: x",
    "details": {}
  }
}
```

## Migration Rules

- 新入口必须优先落在 `packages/*/src/cli*` 或 `packages/cli/src/*`，不再新增面向产品的裸 `scripts/*.mjs` 入口。
- 现有 scripts 保留为内部 runner；公开帮助文案应指向 `velaros ...`。
- 旧的 standalone local-AI protocol 定位已被 workspace/package CLI 取代，不再保留为公开入口。
- `package.json` root scripts 继续服务本仓库开发，但不再承担外部统一入口职责。

## Implementation Order

1. 抽取一套小型 CLI shared helper，避免每个包重复参数解析、JSON payload、envelope 和错误格式化。
2. 新建 `@velaros-ai/cli` 包和 `velaros` 总入口，先接通 `workspace`。
3. 给 `@velaros-ai/system-tools` 增加 `velaros-system` 和 `tools list/call/workflow`。
4. 用同一模板补 `browser-tools`、`office-tools`、`memory-knowledge`。
5. 将 Agent 和 quality 入口正规挂到 `velaros`，旧 scripts 从公开发现面移除。
6. 更新 README 和 package script registry，让推荐入口变成 `velaros ...`。

## Testing

- 每个 CLI runner 先写解析和 envelope 单元测试。
- 每个 package CLI 至少测试：
  - `tools list` 返回该包工具。
  - `tools call` 能执行一个无需宿主能力的工具，或稳定返回 `HOST_CAPABILITY_REQUIRED`。
  - 未知命令和未知工具返回 exit code `2`。
  - inline JSON、file JSON、stdin `-` 的 payload 行为一致。
- `@velaros-ai/cli` 测试：
  - `velaros workspace read ...` 能委托到 workspace runner。
  - `velaros system tools list` 能委托到 system runner。
  - 未知 namespace 返回稳定错误。
  - import CLI module 不产生 stdout/stderr 副作用。

## Non-Goals

- 不在本轮把 Desktop IPC 或 Electron app 实时控制能力强行塞进纯包 CLI；`velaros agent run/verify` 通过 quality 脚本 + `.velaros/agent-runs/` artifact 与 app 共享状态。
- 不在本轮重写 workspace kernel CLI；只接入总门面，并按需要共享 helper。
- 已完成 self-iteration / ai-manager 深层目录与公开 CLI 语义清退；artifact 根为 `.velaros/agent-runs/`。
