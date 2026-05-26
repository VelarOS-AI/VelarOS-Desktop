# Workspace CLI Runner Design

## Summary

`@velaros/workspace` needs a formal CLI layer that serves both human developers and external automation. The new CLI should keep `velaros-workspace` as the package binary, replace the current handwritten command logic, and route all human-friendly commands and machine protocol commands through one shared runner.

## Existing Behavior

- `packages/workspace/package.json` already exposes `velaros-workspace` through `dist/cli.js`.
- `packages/workspace/src/cli.ts` currently contains a small handwritten CLI with `status`, `read`, `search`, `symbols`, `resolve`, `replace`, `json-patch`, and `journal`.
- `scripts/self-iteration/ai-local-cli.mjs` has a richer machine-oriented workspace tools protocol, but it belongs to self-iteration scripts rather than the publishable workspace package.
- `@velaros/workspace` already exports `createRecommendedWorkspace()` and `createAgentTools()`, which are the right foundation for a package-owned CLI protocol.

## Goals

- Add a formal `packages/workspace/src/cli/**` runner layer.
- Support human commands with concise terminal output and optional `--json`.
- Support external AI and automation commands with stable JSON envelopes.
- Keep human commands and machine commands on the same execution path.
- Replace the old `packages/workspace/src/cli.ts` implementation with a thin entrypoint.
- Avoid depending on Desktop, Electron IPC, legacy Desktop workspace collections, or self-iteration scripts.

## Non-Goals

- Do not redesign the workspace kernel APIs.
- Do not move self-iteration smoke and stress workflows into `@velaros/workspace` in the first pass.
- Do not add Desktop approval or live session behavior to the package CLI.
- Do not preserve a legacy CLI implementation alongside the new runner.

## Architecture

The package binary remains `velaros-workspace`, but `packages/workspace/src/cli.ts` becomes a thin entrypoint that calls the new runner.

New modules:

- `packages/workspace/src/cli/args.ts`: parse argv into a structured request.
- `packages/workspace/src/cli/runner.ts`: create the workspace, dispatch commands, measure duration, and return normalized results.
- `packages/workspace/src/cli/workspace-factory.ts`: configure `createRecommendedWorkspace()`, default file filters, secret redaction, and command providers.
- `packages/workspace/src/cli/human-commands.ts`: implement developer-facing commands.
- `packages/workspace/src/cli/tool-commands.ts`: implement machine-facing `tools` commands using `createAgentTools(workspace)`.
- `packages/workspace/src/cli/output.ts`: format text output, JSON envelopes, errors, and exit codes.

The runner is the only command execution layer. Human commands can translate concise flags into workspace or agent-tool inputs, but they should not bypass runner-level output, error, or workspace creation behavior.

## Human Commands

The first implementation should keep useful existing commands and add transaction commands that match the workspace kernel lifecycle:

```bash
velaros-workspace status
velaros-workspace read <path> [--start N] [--end N] [--max-bytes N]
velaros-workspace search <query> [--regex]
velaros-workspace symbols <path>
velaros-workspace resolve <path> --exact <text>
velaros-workspace resolve <path> --symbol <name> [--kind function|class|method]
velaros-workspace prepare-edit --input edit.json
velaros-workspace commit-edit --input edit.json
velaros-workspace apply <transactionId>
velaros-workspace validate [--transaction-id id] [--paths a,b]
velaros-workspace diff <transactionId>
velaros-workspace rollback <transactionId>
velaros-workspace journal
```

Text output should be concise for humans. Every command should support `--json` so the same command can be scripted without switching to the lower-level tools protocol.

## Machine Protocol

The machine surface is intentionally closer to agent tools:

```bash
velaros-workspace tools list --json
velaros-workspace tools call <toolName> --args-json '{...}'
velaros-workspace tools call <toolName> --args-file args.json
velaros-workspace tools workflow --steps-file workflow.json
```

`tools list` returns descriptors from `createAgentTools(workspace)`.

`tools call` validates that the tool exists and then executes its `execute()` function with the parsed arguments.

`tools workflow` accepts an ordered list of steps:

```json
[
  {
    "id": "read-main",
    "tool": "velaros_workspace_read",
    "args": { "path": "src/index.ts", "maxBytes": 4000 }
  }
]
```

The first pass can run workflow steps sequentially. Parallel DAG execution can be added later by mapping workflows onto `velaros_workspace_run_batch` where appropriate.

## JSON Envelope

Machine-readable output uses a stable envelope:

```json
{
  "schemaVersion": 1,
  "kind": "velaros.workspaceCli.toolCall",
  "status": "ok",
  "workspaceRoot": "/path/to/project",
  "durationMs": 42,
  "result": {}
}
```

Human commands with `--json` use the same envelope shape with command-specific `kind` values, such as `velaros.workspaceCli.read` or `velaros.workspaceCli.validate`.

## Error Handling

Errors should be normalized before output:

```json
{
  "schemaVersion": 1,
  "kind": "velaros.workspaceCli.error",
  "status": "error",
  "error": {
    "code": "UNKNOWN_TOOL",
    "message": "Unknown workspace tool: x",
    "details": {}
  }
}
```

Exit codes:

- `0`: success.
- `1`: execution failure or unknown error.
- `2`: argument parsing, JSON parsing, or input schema failure.
- `3`: operation blocked by workspace policy.
- `4`: validation failed while the CLI itself ran correctly.

Text mode can show concise messages, but JSON mode must always emit the normalized error envelope.

## Old CLI Replacement

The current `packages/workspace/src/cli.ts` command implementation should be deleted during implementation. The file remains only as:

- Node shebang.
- Extension/bootstrap import if needed.
- `main(process.argv.slice(2), process.cwd())`.
- Error-to-output fallback for unexpected startup failures.

There should be no `legacy` module and no retained duplicate command dispatcher. Existing command names that remain useful are reimplemented through the new runner.

## Relationship To Self-Iteration CLI

`scripts/self-iteration/ai-local-cli.mjs` should not be imported by `@velaros/workspace`.

The first implementation can leave that script unchanged. A later cleanup can either call the formal `velaros-workspace tools ...` protocol from self-iteration or align its envelopes with the package CLI.

## Testing

Add CLI tests under `packages/workspace/test/cli*.mjs`.

Coverage:

- `status`, `read`, `search`, `prepare-edit`, `commit-edit`, and `validate` work through the new runner.
- `tools list`, `tools call`, and `tools workflow` return valid JSON envelopes.
- `--json` output is parseable and includes `schemaVersion`, `kind`, `status`, `workspaceRoot`, and `durationMs`.
- Unknown commands, invalid JSON, unknown tools, and invalid tool inputs return stable error envelopes and exit codes.
- `packages/workspace/src/cli.ts` is a thin entrypoint and no longer contains the old handwritten dispatcher.

Tests should spawn the built CLI where possible so package `bin` behavior, shebang output, and exit codes are covered.

## Rollout

1. Add the new CLI modules and runner tests.
2. Reimplement existing useful commands on the runner.
3. Add `tools list/call/workflow`.
4. Replace the old `cli.ts` body with the thin entrypoint.
5. Update README CLI examples to include both human and machine commands.
