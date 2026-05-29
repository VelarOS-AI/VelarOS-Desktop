# @velaros/workspace

`@velaros/workspace` is the workspace subsystem for **Velaros Agent OS**. It gives agents a safe, transaction-based way to inspect and edit a local project without letting the model directly overwrite files.

The package is designed as a **workspace kernel**, not as an agent brain. Velaros or your own runtime owns model calls, memory, long-term context, policy orchestration and UI. Workspace owns file facts, snapshots, target resolution, patch transactions, validation, rollback, batch execution and plugin extension points.

## Responsibility

`@velaros/workspace` owns the transaction-safe workspace kernel: file snapshots, target resolution, edit preparation/application, validation, rollback, provider contracts, plugins, CLI, MCP-like adapters and test helpers.

## Public Imports

- `@velaros/workspace`
- `@velaros/workspace/plugins`
- `@velaros/workspace/providers`
- `@velaros/workspace/agent-tools`
- `@velaros/workspace/cli`
- `@velaros/workspace/plugins/jsts`
- `@velaros/workspace/plugins/tree-sitter`
- `@velaros/workspace/plugins/validation`
- `@velaros/workspace/plugins/lsp`
- `@velaros/workspace/plugins/typescript`
- `@velaros/workspace/velaros`
- `@velaros/workspace/mcp`
- `@velaros/workspace/testing`
- `@velaros/workspace/presets`
- `@velaros/workspace/result`

## Boundary

This package must stay an independently publishable workspace kernel. It must not own Desktop IPC, Electron UI, agent loop orchestration, memory/knowledge storage, model adapters, or tool registration policy. Hosts compose those capabilities around the workspace package through providers and adapters.

## What this version includes

This build is intended to be usable as a serious first production integration point:

- transaction-safe workspace kernel;
- snapshot/revision system;
- read, search, symbol listing and target resolution;
- prepare/apply/validate/rollback edit lifecycle;
- base-revision checks, per-file write queues and conservative replay for safe queued edits;
- batch DAG execution with bounded concurrency, dependency handling, atomic rollback and resource conflict checks;
- audit journal;
- hook, pipeline, adapter, patch strategy and validator registries;
- provider boundary for Velaros policy/context/approval/file filtering/secret redaction/command execution/sandbox/telemetry;
- agent-safe tool surface;
- MCP-like tool adapter;
- Velaros bridge;
- text, JSON, Markdown and generic code adapters;
- JS/TS code plugin with AST-backed symbol discovery, method/function/class/interface/type/import resolution and symbol patching;
- optional Tree-sitter provider plugin;
- optional LSP provider plugin;
- command validation plugin for Prettier, ESLint, `tsc` and custom validators;
- CLI;
- tests and examples.

## Install

```bash
npm install @velaros/workspace
```

For local development:

```bash
npm install
npm run build
npm test
```

## Quick start

```ts
import { createRecommendedWorkspace } from '@velaros/workspace'

const workspace = await createRecommendedWorkspace({
  root: process.cwd(),
})

const target = await workspace.resolveTarget({
  path: 'src/auth.ts',
  target: {
    symbol: {
      kind: 'method',
      container: 'AuthService',
      name: 'refreshToken',
    },
  },
  expectedMatches: 1,
})

if (target.status !== 'resolved') throw new Error(target.reason)

const tx = await workspace.prepareEdit({
  operations: [
    {
      targetId: target.target.targetId,
      operation: {
        type: 'replace_symbol',
        replacement: `refreshToken(token: string) {
  if (!token) return ""
  return verify(token)
}`,
      },
    },
  ],
})

console.log(tx.diff)

await workspace.applyEdit({ transactionId: tx.transactionId })
await workspace.validate({ transactionId: tx.transactionId, checks: ['typescript.syntax'] })
```

## Velaros Agent OS integration

```ts
import {
  createVelarosWorkspaceBridge,
  typescriptPlugin,
  validationPlugin,
} from '@velaros/workspace'

const bridge = await createVelarosWorkspaceBridge({
  root: process.cwd(),
  velaros,
  autoRegisterTools: true,
  plugins: [typescriptPlugin(), validationPlugin({ eslint: true, tsc: true })],
})

// Velaros receives tools and can expose them to agents.
const { workspace, tools, mcp } = bridge
```

The bridge maps Velaros providers into workspace providers:

- `policy`
- `approval`
- `fileFilter`
- `secretRedaction`
- `context`
- `command`
- `sandbox`
- `telemetry`
- `logger`

## Agent tool flow

Do not expose raw `write_file` or `replace_lines` tools to models. Use the workspace protocol:

```text
list_files/search
  -> file_stat
  -> bounded read
  -> resolve_target
  -> build_evidence
  -> prepare_edit
  -> review diff
  -> apply_edit
  -> validate
  -> rollback if needed
```

```ts
import { createAgentTools } from '@velaros/workspace'

const tools = createAgentTools(workspace)
```

For model-facing discovery payloads, prefer the compact schema bundle so common
operation structures are emitted once under `$defs` instead of repeated in every
tool schema:

```ts
import { createAgentTools, createWorkspaceToolSchemaBundle } from '@velaros/workspace'

const bundle = createWorkspaceToolSchemaBundle(createAgentTools(workspace))
// bundle.tools[*].inputSchema may reference bundle.$defs through #/$defs/...
```

The exported tools include:

- `velaros_workspace_status`
- `velaros_workspace_read`
- `velaros_workspace_file_stat`
- `velaros_workspace_list_files`
- `velaros_workspace_search`
- `velaros_workspace_symbols`
- `velaros_workspace_resolve_target`
- `velaros_workspace_build_evidence`
- `velaros_workspace_prepare_edit`
- `velaros_workspace_amend_edit`
- `velaros_workspace_commit_edit`
- `velaros_workspace_apply_edit`
- `velaros_workspace_validate`
- `velaros_workspace_rollback`
- `velaros_workspace_diff`
- `velaros_workspace_run_batch`

Recommended inspect flow:

1. `velaros_workspace_list_files` or `velaros_workspace_search` to locate candidates.
2. `velaros_workspace_file_stat` for lightweight metadata before content reads.
3. `velaros_workspace_read` with `range`, `maxBytes`, or pagination for bounded content.
4. `velaros_workspace_resolve_target` to turn a path/query/range into a target id.
5. `velaros_workspace_build_evidence` to package nearby context, revision, and citation.

`velaros_workspace_commit_edit` uses the same operation shape as
`velaros_workspace_prepare_edit`, but performs prepare + overlay validation +
low-risk apply in one call. `velaros_workspace_amend_edit` appends follow-up
operations to an existing transaction. When you do not pass a resolved
`targetId`, put the path inside `operation.path`:

```json
{
  "operations": [
    {
      "operation": {
        "type": "replace_text",
        "path": "src/auth.ts",
        "oldText": "return false",
        "newText": "return true"
      }
    }
  ]
}
```

### Concurrent edits

The kernel coordinates overlapping writes at `apply_edit` time. Same-file applies wait in a per-file queue, then compare the prepared patch base revision with the current file revision. If the operation can be safely replayed against the latest snapshot, the apply result includes `rebasedFiles`; otherwise the kernel returns `BASE_REVISION_MISMATCH` and the owning agent must re-read and prepare a fresh transaction.

Agents should only prefer replay-friendly operations when same-file concurrency is known or likely. In normal single-agent editing, use the operation that best expresses the change. When another session or team worker may edit the same path, prefer unique `oldText`, unique `anchorText`, symbol operations, import operations, or natural `append_text` / `prepend_text` edits when they fit.

## Plugin usage

### JS/TS AST plugin

```ts
import { createWorkspace, typescriptPlugin } from '@velaros/workspace'

const workspace = await createWorkspace({
  root: process.cwd(),
  plugins: [typescriptPlugin()],
})
```

Supported JS/TS operations:

- list symbols;
- resolve functions, methods, classes, interfaces, types, variables and imports;
- replace symbol;
- insert before/after symbol;
- add named/default/namespace/side-effect imports;
- remove imports;
- syntax validation.

### Command validation plugin

```ts
import { validationPlugin } from '@velaros/workspace'

const workspace = await createWorkspace({
  root: process.cwd(),
  plugins: [
    validationPlugin({
      prettier: true,
      eslint: true,
      tsc: true,
    }),
  ],
})
```

Command execution can be routed through Velaros by providing a `command` provider.

### Tree-sitter provider plugin

Workspace does not bundle native Tree-sitter parsers. You inject a provider:

```ts
import { treeSitterPlugin } from '@velaros/workspace/plugins/tree-sitter'

const workspace = await createWorkspace({
  root,
  plugins: [
    treeSitterPlugin({
      provider: {
        id: 'my-tree-sitter',
        listSymbols({ content }) {
          return []
        },
      },
    }),
  ],
})
```

### LSP provider plugin

Workspace does not own language servers. Velaros or your runtime can inject one:

```ts
import { lspPlugin } from '@velaros/workspace/plugins/lsp'

const workspace = await createWorkspace({
  root,
  plugins: [
    lspPlugin({
      provider: {
        async listSymbols({ path, content }) {
          return []
        },
        async diagnostics({ path, content }) {
          return []
        },
      },
    }),
  ],
})
```

## Batch concurrency

```ts
const result = await workspace.runBatch({
  concurrency: 4,
  atomic: true,
  tasks: [
    { id: 'read-a', op: { kind: 'read', input: { path: 'src/a.ts' } } },
    { id: 'read-b', op: { kind: 'read', input: { path: 'src/b.ts' } } },
    {
      id: 'validate',
      dependsOn: ['read-a', 'read-b'],
      op: { kind: 'validate', input: { paths: ['src/a.ts', 'src/b.ts'] } },
    },
  ],
})
```

Batch supports:

- dependencies;
- bounded concurrency;
- resource metadata;
- conflict detection for overlapping read/write or write/write resources;
- optional atomic rollback of applied transactions.

## CLI

Human-friendly commands:

```bash
velaros-workspace status
velaros-workspace read src/index.ts --start 1 --end 40
velaros-workspace search refreshToken
velaros-workspace symbols src/auth.ts
velaros-workspace resolve src/auth.ts --symbol refreshToken --kind function
velaros-workspace prepare-edit --input edit.json
velaros-workspace commit-edit --input edit.json
velaros-workspace validate --paths src/auth.ts
```

Machine-oriented commands return stable JSON envelopes by default:

```bash
velaros-workspace tools list
velaros-workspace tools call velaros_workspace_read --args-json '{"path":"src/index.ts","maxBytes":4000}'
velaros-workspace tools workflow --steps-file workflow.json
```

`tools list` returns the same compact schema bundle shape as
`createWorkspaceToolSchemaBundle`: `schemaVersion`, top-level `$defs`, and
`tools`. This keeps large edit operation schemas model-visible without sending
the same structure repeatedly.

Every human command also supports `--json` for scripted use.

## 1.0 release gate

Before publishing a 1.0 candidate, run:

```bash
npm --workspace @velaros/workspace run preflight:1.0
```

The gate runs the workspace package tests, eval tests, compact schema budget
check, tool file boundary tests, the changed-file tool boundary arch guard, and
a whitespace diff check for the workspace and arch-guard changes.

## Package boundaries

Core owns:

- file snapshots and revisions;
- read/search dispatch;
- target resolution protocol;
- evidence-pack protocol;
- patch transaction lifecycle;
- apply/rollback;
- locks and conflict checks;
- batch execution;
- plugin registries;
- audit journal;
- error taxonomy.

Core does not own:

- model calls;
- long-term memory;
- global Velaros context orchestration;
- product UI;
- project-specific permission policy;
- native Tree-sitter parsers;
- language server lifecycle;
- sandbox/worktree implementation;
- domain-specific document adapters.

Those are providers or plugins.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Velaros integration](docs/VELAROS_INTEGRATION.md)
- [Agent protocol](docs/AGENT_INTEGRATION.md)
- [JS/TS plugin](docs/JSTS_PLUGIN.md)
- [Batch concurrency](docs/BATCH_CONCURRENCY.md)
- [Plugin authoring](docs/PLUGIN_AUTHORING.md)
- [Production readiness](docs/PRODUCTION_READINESS.md)
- [API reference](docs/API.md)
