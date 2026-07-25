# Global Tool Contract Design

## Context

The workspace tool layer has evolved beyond a set of ad hoc `VelaTool` objects. It now acts as a model-facing contract system:

- Tool descriptions are structured into fixed sections.
- Repeated concepts live in one source of truth.
- Examples are typed input objects that can be validated against schemas.
- Complex multi-operation inputs expose discriminated branches instead of enum-plus-prose contracts.
- Workspace schemas are reusable from both `@velaros-ai/workspace` and the desktop wrapper.
- Compact schema bundles deduplicate shared JSON Schema definitions through top-level `$defs`.
- Contract tests and architecture guards prevent accidental drift.

Other tool packages still mostly expose ordinary `VelaTool` collections. The goal is to extract the workspace pattern into a global authoring model so new and migrated tools follow the same contract discipline.

## Goals

1. Introduce a global Tool Contract DSL that becomes the preferred way to author model-facing tools.
2. Preserve existing runtime behavior while changing the authoring and schema-export path incrementally.
3. Make workspace the first consumer of the global DSL with no intentional behavior change.
4. Let desktop `ToolRegistry` consume selected tool contracts as a compact schema bundle.
5. Add global contract gates so future tools cannot regress to unstructured descriptions or opaque schemas.

## Non-Goals

- Do not migrate every browser, office, system, memory, and builtin tool in the first implementation slice.
- Do not remove `VelaTool`; it remains the runtime execution shape and compatibility target.
- Do not make `@velaros-ai/core` depend on the AI SDK, Electron, or desktop runtime types.
- Do not change public workspace tool names, input semantics, or execution behavior during the extraction.

## Recommended Approach

Use a staged extraction:

1. Extract the workspace authoring primitives into a host-agnostic `@velaros-ai/core/tool-contract` module.
2. Convert workspace to use the global primitives while preserving its current fixtures and gates.
3. Add a desktop adapter that turns selected `ToolContractSpec` entries into AI SDK tools and compact schema bundles.
4. Migrate other tool packages category by category.
5. Tighten architecture guards once enough packages use the new authoring style.

This balances safety and direction. A direct all-tool migration would have too much blast radius. A schema-bundle-only extraction would miss the more important workspace win: a disciplined tool authoring contract.

## Architecture

### Core Contract Package

Add a new export surface under `@velaros-ai/core/tool-contract`.

Primary modules:

- `defineTool.ts`: typed `defineTool()` and `defineToolCollection()` helpers.
- `description.ts`: structured description spec, rendering, parsing, and validation helpers.
- `concepts.ts`: global concept registry and `concept()` lookup.
- `schema-bundle.ts`: generic compact bundle generation for selected tools and surfaces.
- `examples.ts`: example registry and schema validation helpers.
- `guards.ts`: reusable predicates for tests and arch guard checks.

`@velaros-ai/core/tool-contract` may depend on `zod` and existing core helpers such as type guards, `ToolDescription`, and `ToolInputBounds`. It must not depend on `ai`, desktop `ToolContext`, Electron, or package-specific APIs.

### Tool Contract Shape

The global authoring object should carry all model-facing contract metadata in one place:

```ts
const readFileTool = defineTool({
  name: 'read_file',
  category: 'workspace-inspect',
  role: 'inspect',
  summary: '读取已定位文件内容。',
  suitable: ['需要读取有界正文窗口。'],
  forbidden: ['不要用于路径发现。'],
  protocol: ['先定位路径，再有界读取。'],
  usage: ['传 paths，并提供 range、maxBytes 或 maxChars。'],
  examples: [{ paths: ['src/app.ts'], range: { endLine: 120 } }],
  notes: [concept('boundedRead'), concept('revisionGuard')],
  schema: readInputSchema,
  permissions: ['fs:read'],
  capabilities: FileReadCapability,
  execute: executeReadFile,
})
```

`defineTool()` returns a `ToolContractSpec<TInput, TContext>` with:

- `name`
- `category`
- `role`
- structured `descriptionSpec`
- rendered `description`
- `schema`
- optional `executeSchema`
- optional `surfaces`
- `permissions`
- optional `capabilities`
- optional `exposure`
- optional availability and concurrency hooks
- `execute`
- validated example inputs

The contract can then be adapted to current runtime shapes:

- Workspace agent tools use an adapter to produce `AgentToolSpec`.
- Desktop tools use an adapter to produce `VelaTool`.
- CLI/MCP-style surfaces use the same contract to expose expanded or compact schemas.

### Roles And Categories

Workspace currently maps `inspect | edit | execute` to workspace categories. The global DSL should allow both:

- a generic `role` used for authoring intent and description defaults;
- an explicit `category` used by the runtime access model.

The global role enum should start small:

- `inspect`
- `edit`
- `execute`
- `control`
- `render`
- `memory`

Roles are descriptive and can influence description defaults or lint rules. Categories remain the runtime authorization boundary.

### Concepts

Use two-level concept registries:

1. Global concepts in core:
   - bounded read
   - path safety
   - approval required
   - destructive action
   - artifact output
   - pagination
   - schema-bound examples
2. Package concepts near each domain:
   - workspace: `targetId`, `revision`, edit lifecycle
   - browser: viewport, selector, page state, recipe artifacts
   - office: output path, render-and-verify, conversion dependencies
   - system: command risk, shell environment, workspace root admission

Package concepts should be registries that can compose with the global registry, not hard-coded branches in core.

### Schema Bundle

Extract workspace's compact bundle generator into a generic form:

```ts
createToolSchemaBundle(tools, {
  schemaVersion: 1,
  sharedSchemaId: '__shared',
  sharedSchemaExternalUri: 'tool-contract-shared',
  maxInlineSharedDefChars: 120,
})
```

The bundle should:

- register all selected Zod schemas together;
- use `$ref` for reused definitions;
- normalize shared refs to `#/$defs/...`;
- strip non-model metadata such as `$schema`, `$id`, and `~standard`;
- apply read-bound JSON Schema constraints;
- inline tiny single-use definitions;
- shorten shared definition names;
- preserve local property descriptions when a property is represented by `$ref`;
- expose deterministic output for contract fixtures.

Workspace can keep `createWorkspaceToolSchemaBundle()` as a thin wrapper around the generic bundler to preserve its public API.

### Desktop ToolRegistry Integration

Desktop `ToolRegistry` currently selects a surface per visible tool and exposes one AI SDK schema per tool. With Tool Contracts, the flow becomes:

1. Filter visible tools by current context, permissions, category, and allow list.
2. Select the active surface for each tool.
3. Convert selected surfaces to `ToolSchemaSource[]`.
4. Build one compact schema bundle for the visible set.
5. Create AI SDK `tool()` entries using each bundle tool's `inputSchema`.
6. Keep Zod validation bound to the selected surface schema.
7. Normalize surface input before execution as it does today.

The runtime still executes individual tools. The bundle only changes the model-facing schema representation and budgeting.

### File Boundaries

Preserve and generalize the workspace `.tool.ts` discipline:

- Files declaring tools must use `.tool.ts`.
- `.tool.ts` files may contain schema constants, tool contract declarations, and one aggregate export.
- Execution implementation belongs in adjacent ordinary modules.
- Complex discriminated unions must define each branch as a named schema constant with a branch-level description.
- Descriptions must not hard-code retired aliases or canonical tool names when a shared constant should be used.

This keeps tool files readable as contracts rather than implementation buckets.

## Migration Plan

### Phase 1: Extract Contract Primitives

- Add `@velaros-ai/core/tool-contract`.
- Move or wrap the structured description builder behind global names.
- Extract generic schema bundle generation from workspace.
- Add tests for description rendering, example validation, and generic bundle output.

Workspace remains behaviorally unchanged in this phase.

### Phase 2: Workspace First Consumer

- Replace workspace-local `defineWorkspaceTool()`, `buildToolDescription()`, and schema bundle internals with global primitives.
- Keep workspace-specific roles, concepts, and wrappers where helpful.
- Preserve existing workspace contract tests and explain any fixture hash change.

### Phase 3: Desktop Bundle Adapter

- Add a `ToolContractSurfaceCatalog` or extend `ToolSurfaceCatalog` to build compact bundles for visible tools.
- Keep the old per-tool schema path as a fallback for tools not yet migrated.
- Add tests that compare validation behavior before and after bundle exposure.

### Phase 4: Category Migrations

Migrate tools in low-risk order:

1. builtin/general tools
2. system inspect/control tools
3. browser inspect/session tools
4. browser interaction and page-data tools
5. office tools
6. memory and knowledge tools

Each category migration gets its own focused contract tests and budget check.

### Phase 5: Enforce New Authoring Style

Once most built-in packages have migrated:

- Require new built-in tools to use `defineTool()`.
- Reject raw string descriptions in `.tool.ts`.
- Reject examples that are not schema-checked objects.
- Enforce bundle budgets per category or run profile.

## Testing And Gates

Add or extend tests for:

- structured descriptions;
- parameter descriptions;
- example objects parse with their declared schemas;
- all contract schemas convert to JSON Schema;
- all bundle `$ref` values resolve;
- read-bound refinements appear in JSON Schema;
- record schemas preserve `additionalProperties`;
- multi-operation inputs expose described discriminated branches;
- `.tool.ts` file boundaries;
- category bundle size budgets;
- workspace contract fixture stability.

The existing workspace fixture remains the strongest guard for the first migration.

## Risks

### Fixture Drift

Moving bundle code can change `$defs` order or names. Mitigation: keep deterministic ordering, preserve wrapper behavior, and review any workspace fixture hash change explicitly.

### Over-Generalizing Core

Core should define the authoring contract, not every domain concept. Package concept registries prevent core from becoming a dumping ground.

### ToolRegistry Compatibility

AI SDK schema wrappers still need per-tool validation callbacks. The bundle adapter must keep a selected surface schema per tool and only use the bundle for model-facing JSON Schema.

### Partial Migration Confusion

During migration, some tools will be contract-backed and others raw `VelaTool`. The registry should support both paths and surface diagnostics so authors know which tools remain unmigrated.

## Success Criteria

- Workspace uses global contract primitives without intentional behavior changes.
- Workspace contract tests and release gates still pass.
- A visible tool set can be exported as a compact global bundle.
- New global tests prove examples, descriptions, and JSON Schemas are contract-checked.
- The next package migration can be done by following the new DSL without copying workspace-specific code.
