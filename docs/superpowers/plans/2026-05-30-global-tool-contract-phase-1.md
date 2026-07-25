# Global Tool Contract Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract the workspace tool authoring contract into a host-agnostic global DSL and make workspace consume it without intentional behavior changes.

**Architecture:** Add `@velaros-ai/core/tool-contract` as the source for structured tool descriptions, typed examples, concepts, and compact schema bundles. Keep existing workspace public APIs as wrappers so current workspace tests and desktop integrations continue to work while new packages can adopt the global contract incrementally.

**Tech Stack:** TypeScript, Zod 4, Bun tests, existing `@velaros-ai/core` utilities, existing workspace package tests.

---

## Scope

This plan implements the first slice from [Global Tool Contract Design](../specs/2026-05-30-global-tool-contract-design.md):

- Add global contract primitives in `@velaros-ai/core/tool-contract`.
- Move the generic schema bundle logic out of workspace.
- Make workspace wrappers delegate to the global primitives.
- Preserve workspace tool names, schemas, examples, and runtime behavior.

This plan does not migrate browser, office, system, memory, or builtin tools.

## File Structure

- `packages/core/src/tool-contract/types.ts`: shared contract types such as `ToolContractSpec`, `ToolContractRole`, and surface definitions.
- `packages/core/src/tool-contract/examples.ts`: typed example registry plus compact example rendering.
- `packages/core/src/tool-contract/concepts.ts`: global and composable concept registry helpers.
- `packages/core/src/tool-contract/define.ts`: `defineToolContract()` and `buildToolContractDescription()`.
- `packages/core/src/tool-contract/schema-bundle.ts`: generic compact schema bundle generator.
- `packages/core/src/tool-contract/index.ts`: public barrel for the new module.
- `packages/core/src/index.ts`: root export for source consumers.
- `packages/core/package.json`: published subpath export for `./tool-contract`.
- `packages/workspace/src/tool-factory.ts`: workspace compatibility wrapper around global contract primitives.
- `packages/workspace/src/tool-schema.ts`: workspace compatibility wrapper around global schema bundle generation.
- `packages/workspace/src/tool-concepts.ts`: keep workspace concept names local, optionally using the global concept helpers.
- `src/test/shared/tool-contract/ToolContractDefinition.test.ts`: global description, example, and concept tests.
- `src/test/shared/tool-contract/ToolSchemaBundle.test.ts`: generic bundle behavior tests.
- `src/test/archGuard/ToolContractExtraction.test.ts`: source boundary checks that workspace wrappers delegate to core.
- `packages/workspace/test/workspace.test.mjs`: add one workspace wrapper parity test.

## Task 1: Core Tool Contract Definition Primitives

**Files:**
- Create: `src/test/shared/tool-contract/ToolContractDefinition.test.ts`
- Create: `packages/core/src/tool-contract/types.ts`
- Create: `packages/core/src/tool-contract/examples.ts`
- Create: `packages/core/src/tool-contract/concepts.ts`
- Create: `packages/core/src/tool-contract/define.ts`
- Create: `packages/core/src/tool-contract/index.ts`

- [ ] **Step 1: Write the failing contract definition test**

Create `src/test/shared/tool-contract/ToolContractDefinition.test.ts`:

```ts
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import {
  createToolConceptLookup,
  defineToolConcepts,
  defineToolContract,
  isToolContractSpec,
  renderToolExampleInputs,
  ToolContractExampleRegistry,
} from '@velaros-ai/core/tool-contract'
import { isStructuredToolDescription } from '@velaros-ai/core/utils/ToolDescription'

test('defineToolContract renders structured descriptions and records typed examples', () => {
  const examples = new ToolContractExampleRegistry()
  const tool = defineToolContract(
    {
      name: 'sample_read',
      category: 'workspace-inspect',
      role: 'inspect',
      summary: '读取已定位文件内容。',
      suitable: ['需要读取有界正文窗口。'],
      forbidden: ['不要用于路径发现。'],
      protocol: ['先定位路径，再有界读取。'],
      usage: ['传 paths，并提供 range、maxBytes 或 maxChars。'],
      examples: [{ paths: ['src/app.ts'], maxChars: 1000 }],
      notes: ['读取必须有界。'],
      schema: z.strictObject({
        paths: z.array(z.string()).min(1),
        maxChars: z.number().int().positive(),
      }),
      permissions: ['fs:read'],
      execute: async (input) => input.paths,
    },
    examples
  )

  assert.equal(isToolContractSpec(tool), true)
  assert.equal(tool.name, 'sample_read')
  assert.equal(tool.category, 'workspace-inspect')
  assert.equal(tool.role, 'inspect')
  assert.equal(isStructuredToolDescription(tool.description), true)
  assert.match(tool.description, /^描述：读取已定位文件内容。/)
  assert.match(tool.description, /强制流程：\n- 先定位路径，再有界读取。/)
  assert.deepEqual(examples.get('sample_read'), [{ paths: ['src/app.ts'], maxChars: 1000 }])
  assert.deepEqual(renderToolExampleInputs([{ paths: ['src/app.ts'], maxChars: 1000 }]), [
    "调用参数示例：{ paths: ['src/app.ts'], maxChars: 1000 }。",
  ])
})

test('tool concept lookup composes package-specific concepts without hard-coding domains in core', () => {
  const WorkspaceConcepts = defineToolConcepts({
    revisionGuard: '编辑前应取得最新 revision。',
    targetId: '优先使用 targetId。',
  })
  const workspaceConcept = createToolConceptLookup(WorkspaceConcepts)

  assert.equal(workspaceConcept('revisionGuard'), '编辑前应取得最新 revision。')
  assert.equal(workspaceConcept('targetId'), '优先使用 targetId。')
})
```

- [ ] **Step 2: Run the new test and verify it fails because the module is missing**

Run:

```bash
bun test src/test/shared/tool-contract/ToolContractDefinition.test.ts
```

Expected: FAIL with an import resolution error for `@velaros-ai/core/tool-contract`.

- [ ] **Step 3: Add shared contract types**

Create `packages/core/src/tool-contract/types.ts`:

```ts
import type { z } from 'zod'

import type {
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolEffectDescriptor,
  ToolExposurePolicy,
  ToolPermission,
  ToolSurfaceProfileId,
} from '../types/tool'

export type NonEmptyToolContractList<T = string> = readonly [T, ...T[]]

export type ToolContractRole =
  | 'inspect'
  | 'edit'
  | 'execute'
  | 'control'
  | 'render'
  | 'memory'

export interface ToolContractDescriptionSpec {
  role: ToolContractRole
  summary: string
  suitable: NonEmptyToolContractList
  forbidden: NonEmptyToolContractList
  protocol?: NonEmptyToolContractList
  usage: NonEmptyToolContractList
  examples: NonEmptyToolContractList<Record<string, unknown>>
  notes: NonEmptyToolContractList
}

export interface ToolContractSurface<
  TSurfaceInput extends Record<string, unknown> = Record<string, unknown>,
  TBaseInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
> {
  description: string
  schema: z.ZodType<TSurfaceInput>
  normalize?: (input: TSurfaceInput, ctx: TContext) => TBaseInput
}

export interface DefineToolContractInput<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
> extends ToolContractDescriptionSpec {
  name: string
  category: ToolCategoryId
  schema: z.ZodType<TInput>
  executeSchema?: z.ZodType<TInput>
  surfaces?: Partial<Record<ToolSurfaceProfileId, ToolContractSurface<any, TInput, TContext>>>
  permissions?: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  exposure?: ToolExposurePolicy
  isAvailable?: (ctx: TContext) => boolean
  isConcurrencySafe?: (input: TInput) => boolean
  resolveToolEffect?: (input: TInput, ctx: TContext) => ToolEffectDescriptor
  execute: (input: TInput, ctx: TContext) => Promise<unknown> | unknown
}

export interface ToolContractSpec<
  TInput extends Record<string, unknown> = Record<string, unknown>,
  TContext = unknown,
> extends Omit<DefineToolContractInput<TInput, TContext>, 'summary' | 'suitable' | 'forbidden' | 'protocol' | 'usage' | 'examples' | 'notes'> {
  descriptionSpec: ToolContractDescriptionSpec
  description: string
  examples: NonEmptyToolContractList<Record<string, unknown>>
}
```

- [ ] **Step 4: Add typed example helpers**

Create `packages/core/src/tool-contract/examples.ts`:

```ts
import { isArray, isBoolean, isNull, isNumber, isRecord, isString } from '../typeGuards'

function serializeToolExampleInput(value: unknown): string {
  if (isString(value)) return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  if (isNumber(value) || isBoolean(value)) return String(value)
  if (isNull(value)) return 'null'
  if (isArray(value)) return `[${value.map(serializeToolExampleInput).join(', ')}]`
  if (isRecord(value)) {
    const entries = Object.entries(value).map(([key, nested]) => {
      const renderedKey = /^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`
      return `${renderedKey}: ${serializeToolExampleInput(nested)}`
    })
    return entries.isEmpty ? '{}' : `{ ${entries.join(', ')} }`
  }
  return 'null'
}

function renderToolExampleInputs(examples: readonly Record<string, unknown>[]): string[] {
  return examples.map((example) => `调用参数示例：${serializeToolExampleInput(example)}。`)
}

class ToolContractExampleRegistry {
  private readonly examplesByToolName = new Map<string, ReadonlyArray<Record<string, unknown>>>()

  public set(toolName: string, examples: ReadonlyArray<Record<string, unknown>>): void {
    this.examplesByToolName.set(toolName, examples)
  }

  public get(toolName: string): ReadonlyArray<Record<string, unknown>> | undefined {
    return this.examplesByToolName.get(toolName)
  }

  public snapshot(): ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>> {
    return this.examplesByToolName
  }
}

const DefaultToolContractExampleRegistry = new ToolContractExampleRegistry()

export {
  DefaultToolContractExampleRegistry,
  renderToolExampleInputs,
  serializeToolExampleInput,
  ToolContractExampleRegistry,
}
```

- [ ] **Step 5: Add concept helpers**

Create `packages/core/src/tool-contract/concepts.ts`:

```ts
type ToolConceptRegistry = Record<string, string>

const GlobalToolConcepts = {
  boundedRead: '读取必须有界：提供范围、字节数、字符数上限，或显式选择无界读取。',
  pathSafety: '路径必须在已授权的工作区或宿主允许的文件系统边界内。',
  approvalRequired: '高风险或有副作用操作必须经过运行时审批策略。',
  destructiveAction: '删除、覆盖、执行命令或控制输入前必须确认作用范围。',
  artifactOutput: '产物应返回可追踪路径、格式和生成状态。',
  pagination: '列表型结果必须提供数量上限或分页参数。',
  schemaBoundExamples: '示例必须是可被工具 schema 解析的参数对象。',
} as const

function defineToolConcepts<TConcepts extends ToolConceptRegistry>(concepts: TConcepts): TConcepts {
  return concepts
}

function createToolConceptLookup<TConcepts extends ToolConceptRegistry>(concepts: TConcepts) {
  return <TId extends keyof TConcepts & string>(id: TId): TConcepts[TId] => concepts[id]
}

const globalToolConcept = createToolConceptLookup(GlobalToolConcepts)

export {
  createToolConceptLookup,
  defineToolConcepts,
  globalToolConcept,
  GlobalToolConcepts,
}
export type { ToolConceptRegistry }
```

- [ ] **Step 6: Add contract definition helper**

Create `packages/core/src/tool-contract/define.ts`:

```ts
import { structureToolDescriptionForModel } from '../utils/ToolDescription'

import {
  DefaultToolContractExampleRegistry,
  renderToolExampleInputs,
  type ToolContractExampleRegistry,
} from './examples'
import type {
  DefineToolContractInput,
  ToolContractDescriptionSpec,
  ToolContractSpec,
} from './types'

function buildToolContractDescription(
  name: string,
  categoryId: DefineToolContractInput['category'],
  spec: ToolContractDescriptionSpec,
  examples: ToolContractExampleRegistry = DefaultToolContractExampleRegistry
): string {
  examples.set(name, spec.examples)
  return structureToolDescriptionForModel({
    categoryId,
    description: spec.summary,
    suitable: spec.suitable,
    forbidden: spec.forbidden,
    protocol: spec.protocol,
    usage: spec.usage,
    examples: renderToolExampleInputs(spec.examples),
    notes: spec.notes,
  })
}

function defineToolContract<
  TInput extends Record<string, unknown>,
  TContext = unknown,
>(
  input: DefineToolContractInput<TInput, TContext>,
  examples: ToolContractExampleRegistry = DefaultToolContractExampleRegistry
): ToolContractSpec<TInput, TContext> {
  const descriptionSpec: ToolContractDescriptionSpec = {
    role: input.role,
    summary: input.summary,
    suitable: input.suitable,
    forbidden: input.forbidden,
    protocol: input.protocol,
    usage: input.usage,
    examples: input.examples,
    notes: input.notes,
  }
  return {
    name: input.name,
    category: input.category,
    role: input.role,
    descriptionSpec,
    description: buildToolContractDescription(input.name, input.category, descriptionSpec, examples),
    examples: input.examples,
    schema: input.schema,
    executeSchema: input.executeSchema,
    surfaces: input.surfaces,
    permissions: input.permissions ?? [],
    capabilities: input.capabilities,
    exposure: input.exposure,
    isAvailable: input.isAvailable,
    isConcurrencySafe: input.isConcurrencySafe,
    resolveToolEffect: input.resolveToolEffect,
    execute: input.execute,
  }
}

function isToolContractSpec(value: unknown): value is ToolContractSpec<Record<string, unknown>, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    'category' in value &&
    'role' in value &&
    'description' in value &&
    'schema' in value &&
    'execute' in value
  )
}

export { buildToolContractDescription, defineToolContract, isToolContractSpec }
```

- [ ] **Step 7: Add contract module barrel**

Create `packages/core/src/tool-contract/index.ts`:

```ts
export * from './concepts'
export * from './define'
export * from './examples'
export * from './types'
```

- [ ] **Step 8: Run the contract definition test and verify it passes**

Run:

```bash
bun test src/test/shared/tool-contract/ToolContractDefinition.test.ts
```

Expected: PASS.

- [ ] **Step 9: Commit Task 1**

Run:

```bash
git add packages/core/src/tool-contract src/test/shared/tool-contract/ToolContractDefinition.test.ts
git commit -m "feat: add core tool contract definitions"
```

## Task 2: Generic Compact Schema Bundle

**Files:**
- Create: `src/test/shared/tool-contract/ToolSchemaBundle.test.ts`
- Create: `packages/core/src/tool-contract/schema-bundle.ts`
- Modify: `packages/core/src/tool-contract/index.ts`

- [ ] **Step 1: Write the failing schema bundle test**

Create `src/test/shared/tool-contract/ToolSchemaBundle.test.ts`:

```ts
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import { createToolSchemaBundle, schemaToInputSchema } from '@velaros-ai/core/tool-contract'

function collectRefs(value: unknown, refs: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((item) => collectRefs(item, refs))
    return refs
  }
  if (!value || typeof value !== 'object') return refs
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === '$ref' && typeof nested === 'string') refs.push(nested)
    else collectRefs(nested, refs)
  }
  return refs
}

test('createToolSchemaBundle extracts shared definitions and keeps refs resolvable', () => {
  const sharedTargetSchema = z.strictObject({
    path: z.string().describe('工作区相对路径。'),
    revision: z.string().describe('文件 revision。'),
  }).describe('带 revision 的目标。')
  const tools = [
    {
      name: 'read_target',
      description: '描述：读取目标。\n\n适合：\n- 测试。\n\n禁止：\n- 测试。\n\n用法：\n- 测试。\n\n示例：\n- 测试。\n\n注意：\n- 测试。',
      schema: z.strictObject({
        target: sharedTargetSchema,
      }),
    },
    {
      name: 'validate_target',
      description: '描述：校验目标。\n\n适合：\n- 测试。\n\n禁止：\n- 测试。\n\n用法：\n- 测试。\n\n示例：\n- 测试。\n\n注意：\n- 测试。',
      schema: z.strictObject({
        target: sharedTargetSchema,
      }),
    },
  ]

  const bundle = createToolSchemaBundle(tools, { sharedSchemaExternalUri: 'test-shared' })

  assert.equal(bundle.schemaVersion, 1)
  assert.deepEqual(bundle.tools.map((tool) => tool.name), ['read_target', 'validate_target'])
  assert.ok(Object.keys(bundle.$defs).length > 0)
  assert.ok(JSON.stringify(bundle.tools).includes('#/$defs/'))
  for (const ref of collectRefs(bundle)) {
    assert.match(ref, /^#\/\$defs\//)
    assert.ok(bundle.$defs[ref.slice('#/$defs/'.length)], `missing shared def for ${ref}`)
  }
})

test('schemaToInputSchema adds model-visible read bounds for read-like schemas', () => {
  const readSchema = z.strictObject({
    paths: z.array(z.string()).min(1),
    range: z.strictObject({
      startLine: z.number().optional(),
      endLine: z.number().optional(),
    }).optional(),
    maxBytes: z.number().optional(),
    maxChars: z.number().optional(),
    allowUnbounded: z.boolean().optional(),
  })

  const inputSchema = schemaToInputSchema(readSchema)
  const requiredFields = new Set(
    ((inputSchema.anyOf ?? []) as Array<{ required?: string[] }>).flatMap((branch) => branch.required ?? [])
  )

  assert.equal(requiredFields.has('range'), true)
  assert.equal(requiredFields.has('maxBytes'), true)
  assert.equal(requiredFields.has('maxChars'), true)
  assert.equal(requiredFields.has('allowUnbounded'), true)
})
```

- [ ] **Step 2: Run the schema bundle test and verify it fails because exports are missing**

Run:

```bash
bun test src/test/shared/tool-contract/ToolSchemaBundle.test.ts
```

Expected: FAIL with missing exports `createToolSchemaBundle` and `schemaToInputSchema`.

- [ ] **Step 3: Move workspace bundle logic into core**

Create `packages/core/src/tool-contract/schema-bundle.ts` by moving the implementation from `packages/workspace/src/tool-schema.ts` and applying these public-name changes:

```ts
export interface ToolSchemaSource {
  name: string
  description: string
  schema: z.ZodType
}

export interface ToolSchemaBundle {
  schemaVersion: 1
  $defs: Record<string, unknown>
  tools: Array<{
    name: string
    description: string
    inputSchema: Record<string, unknown>
  }>
}

export interface CreateToolSchemaBundleOptions {
  schemaVersion?: 1
  sharedSchemaId?: string
  sharedSchemaExternalUri?: string
  maxInlineSharedDefChars?: number
}

export function schemaToInputSchema(schema: z.ZodType): Record<string, unknown>

export function createToolSchemaBundle(
  tools: readonly ToolSchemaSource[],
  options: CreateToolSchemaBundleOptions = {}
): ToolSchemaBundle
```

Keep these helper behaviors identical to the workspace implementation:

- `stripSchemaMetadata()`
- `normalizeSharedSchemaRefs()`
- `inlineSingleUseSharedDefinitions()`
- `shortenSharedDefinitionNames()`
- `attachSharedReferenceDescriptions()`
- `withReadBoundJsonSchemaConstraints()`

Use these defaults inside `createToolSchemaBundle()`:

```ts
const sharedSchemaId = options.sharedSchemaId ?? '__shared'
const sharedSchemaExternalUri = options.sharedSchemaExternalUri ?? 'tool-contract-shared'
const inlineSharedDefMaxChars = options.maxInlineSharedDefChars ?? 120
```

- [ ] **Step 4: Export the schema bundle API**

Modify `packages/core/src/tool-contract/index.ts`:

```ts
export * from './concepts'
export * from './define'
export * from './examples'
export * from './schema-bundle'
export * from './types'
```

- [ ] **Step 5: Run the schema bundle test and verify it passes**

Run:

```bash
bun test src/test/shared/tool-contract/ToolSchemaBundle.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit Task 2**

Run:

```bash
git add packages/core/src/tool-contract src/test/shared/tool-contract/ToolSchemaBundle.test.ts
git commit -m "feat: add generic tool schema bundle"
```

## Task 3: Core Package Exports

**Files:**
- Create: `src/test/shared/tool-contract/ToolContractPackageExport.test.ts`
- Modify: `packages/core/package.json`
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: Write the failing package export test**

Create `src/test/shared/tool-contract/ToolContractPackageExport.test.ts`:

```ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

test('@velaros-ai/core publishes the tool-contract subpath', () => {
  const packageJson = JSON.parse(readFileSync('packages/core/package.json', 'utf8')) as {
    exports: Record<string, unknown>
  }

  assert.deepEqual(packageJson.exports['./tool-contract'], {
    types: './dist/tool-contract/index.d.ts',
    import: './dist/tool-contract/index.js',
  })
})
```

- [ ] **Step 2: Run the package export test and verify it fails**

Run:

```bash
bun test src/test/shared/tool-contract/ToolContractPackageExport.test.ts
```

Expected: FAIL because `packages/core/package.json` does not yet expose `./tool-contract`.

- [ ] **Step 3: Add the package subpath export**

Modify `packages/core/package.json` inside `exports`:

```json
"./tool-contract": {
  "types": "./dist/tool-contract/index.d.ts",
  "import": "./dist/tool-contract/index.js"
}
```

Keep the existing export entries unchanged.

- [ ] **Step 4: Add the source root export**

Modify `packages/core/src/index.ts`:

```ts
import './extensions'
export * from './assert'
export * from './cli'
export * from './error'
export * from './result'
export * from './tool-contract'
export * from './types'
```

- [ ] **Step 5: Run the package export test and verify it passes**

Run:

```bash
bun test src/test/shared/tool-contract/ToolContractPackageExport.test.ts
```

Expected: PASS.

- [ ] **Step 6: Run the core build and verify it passes**

Run:

```bash
npm --workspace @velaros-ai/core run build
```

Expected: PASS and `packages/core/dist/tool-contract/index.js` exists.

- [ ] **Step 7: Commit Task 3**

Run:

```bash
git add packages/core/package.json packages/core/src/index.ts packages/core/dist src/test/shared/tool-contract/ToolContractPackageExport.test.ts
git commit -m "chore: export core tool contract module"
```

## Task 4: Workspace Wrappers Use Global Contract Primitives

**Files:**
- Create: `src/test/archGuard/ToolContractExtraction.test.ts`
- Modify: `packages/workspace/test/workspace.test.mjs`
- Modify: `packages/workspace/src/tool-factory.ts`
- Modify: `packages/workspace/src/tool-concepts.ts`
- Modify: `packages/workspace/src/tool-schema.ts`

- [ ] **Step 1: Add a failing source boundary test**

Create `src/test/archGuard/ToolContractExtraction.test.ts`:

```ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

test('workspace tool schema bundle delegates to core tool-contract', () => {
  const source = readFileSync('packages/workspace/src/tool-schema.ts', 'utf8')

  assert.match(source, /@velaros\/core\/tool-contract/)
  assert.doesNotMatch(source, /z\.registry/)
  assert.doesNotMatch(source, /function stripSchemaMetadata/)
})

test('workspace tool factory delegates descriptions and examples to core tool-contract', () => {
  const source = readFileSync('packages/workspace/src/tool-factory.ts', 'utf8')

  assert.match(source, /@velaros\/core\/tool-contract/)
  assert.match(source, /buildToolContractDescription/)
  assert.match(source, /ToolContractExampleRegistry/)
})
```

- [ ] **Step 2: Run the source boundary test and verify it fails**

Run:

```bash
bun test src/test/archGuard/ToolContractExtraction.test.ts
```

Expected: FAIL because workspace still owns local schema bundle and factory internals.

- [ ] **Step 3: Add a workspace wrapper parity test**

Modify `packages/workspace/test/workspace.test.mjs` imports to include the global bundler:

```js
import { createToolSchemaBundle } from '@velaros-ai/core/tool-contract'
```

Add this test near the existing compact bundle test:

```js
test('workspace schema bundle delegates to the global tool contract bundler', async () => {
  const root = await tmp()
  const workspace = await createWorkspace({ root })
  const tools = createAgentTools(workspace)

  assert.deepEqual(
    createWorkspaceToolSchemaBundle(tools),
    createToolSchemaBundle(tools, { sharedSchemaExternalUri: 'workspace-shared' })
  )
})
```

- [ ] **Step 4: Run the workspace parity test as a characterization check**

Run:

```bash
npm --workspace @velaros-ai/core run build
npm --workspace @velaros-ai/workspace run test -- --test-name-pattern "workspace schema bundle delegates"
```

Expected: PASS if the generic bundle implementation already matches the local workspace output exactly; FAIL only if extraction changed output semantics. Fix any semantic mismatch before editing workspace wrappers.

- [ ] **Step 5: Replace workspace tool-factory internals with global primitives**

Modify `packages/workspace/src/tool-factory.ts` so it keeps the same public exports but delegates to core:

```ts
import { type z } from 'zod'

import {
  buildToolContractDescription,
  ToolContractExampleRegistry,
  type NonEmptyToolContractList,
  type ToolContractDescriptionSpec,
} from '@velaros-ai/core/tool-contract'
import type { ToolCategoryId } from '@velaros-ai/core/types'

import type { AgentToolSpec } from './agent-tools.js'

type WorkspaceToolRole = 'inspect' | 'edit' | 'execute'

const RoleToCategoryId: Record<WorkspaceToolRole, ToolCategoryId> = {
  inspect: 'workspace-inspect',
  edit: 'workspace-edit',
  execute: 'workspace-execute',
}

interface ToolDescriptionSpec extends Omit<ToolContractDescriptionSpec, 'role' | 'examples'> {
  role: WorkspaceToolRole
  examples: NonEmptyToolContractList<Record<string, unknown>>
}

interface DefineWorkspaceToolInput<TInput> extends ToolDescriptionSpec {
  name: string
  schema: z.ZodType<TInput>
  executeSchema?: z.ZodType<TInput>
  execute: AgentToolSpec<TInput>['execute']
}

const WorkspaceToolExampleRegistry = new ToolContractExampleRegistry()

export function buildToolDescription(name: string, spec: ToolDescriptionSpec): string {
  return buildToolContractDescription(
    name,
    RoleToCategoryId[spec.role],
    spec,
    WorkspaceToolExampleRegistry
  )
}

export function defineWorkspaceTool<TInput extends Record<string, unknown>>(
  input: DefineWorkspaceToolInput<TInput>
): AgentToolSpec<TInput> {
  return {
    name: input.name,
    description: buildToolDescription(input.name, input),
    schema: input.schema,
    executeSchema: input.executeSchema,
    execute: input.execute,
  }
}

export function getWorkspaceToolExampleInputs(): ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>> {
  return WorkspaceToolExampleRegistry.snapshot()
}
```

This compatibility wrapper keeps workspace execution signatures unchanged while moving description rendering and example storage to the global contract layer.

- [ ] **Step 6: Convert workspace concepts to use global concept helpers**

Modify `packages/workspace/src/tool-concepts.ts`:

```ts
import { createToolConceptLookup, defineToolConcepts } from '@velaros-ai/core/tool-contract'

export const WorkspaceConcepts = defineToolConcepts({
  preferTargetId: '优先使用已解析 targetId；无法提前解析目标时再退回 path 定位。',
  targetIdBindsRevision: 'targetId 绑定 revision，文件变更后需重新解析。',
  revisionGuard: '编辑前应取得最新 snapshot.revision 并作为 baseRevision 防护乐观锁。',
  boundedRead: '读取必须有界：range、maxBytes、maxChars 三选一，或显式传 allowUnbounded:true。',
  pathInOperation: '没有 targetId 时，path 必须写在 operation 内。',
  pathDiscovery: '按文件名、目录名或 glob 发现路径时使用路径发现工具，而不是正文搜索。',
  editLifecycle:
    '简单改动优先用 commit_edit（prepare+validate+apply 合一）；需人工审阅大 diff 时再拆成 prepare→apply。',
  postconditionDefault:
    '默认 core 只直接执行 must_contain、must_not_contain、changed_files_allowlist、max_changed_lines；其余类型需注册对应 validator 才生效。',
  validatorsFromStatus: '可用校验器 id 见 status().validators。',
} as const)

export type WorkspaceConceptId = keyof typeof WorkspaceConcepts

export const concept = createToolConceptLookup(WorkspaceConcepts)
```

- [ ] **Step 7: Replace workspace schema bundle with a wrapper**

Modify `packages/workspace/src/tool-schema.ts` so public names remain unchanged:

```ts
import {
  createToolSchemaBundle,
  schemaToInputSchema,
  type ToolSchemaBundle,
  type ToolSchemaSource,
} from '@velaros-ai/core/tool-contract'

export type { ToolSchemaSource }
export type WorkspaceToolSchemaBundle = ToolSchemaBundle
export { schemaToInputSchema }

export function createWorkspaceToolSchemaBundle(
  tools: readonly ToolSchemaSource[]
): WorkspaceToolSchemaBundle {
  return createToolSchemaBundle(tools, {
    sharedSchemaExternalUri: 'workspace-shared',
  })
}
```

- [ ] **Step 8: Run workspace contract tests and verify they pass**

Run:

```bash
bun test src/test/archGuard/ToolContractExtraction.test.ts
npm --workspace @velaros-ai/core run build
npm --workspace @velaros-ai/workspace test
```

Expected: PASS. If the workspace compact bundle fixture hash changes only because of deterministic shared definition naming from the extracted generic bundler, update `packages/workspace/test/fixtures/workspace-tool-schema-contract.json` after confirming `toolNames`, `editOperationTypes`, `postconditionTypes`, and `batchKinds` are unchanged.

- [ ] **Step 9: Commit Task 4**

Run:

```bash
git add packages/workspace/src/tool-factory.ts packages/workspace/src/tool-concepts.ts packages/workspace/src/tool-schema.ts packages/workspace/test/workspace.test.mjs packages/workspace/test/fixtures/workspace-tool-schema-contract.json src/test/archGuard/ToolContractExtraction.test.ts
git commit -m "refactor: use core tool contract in workspace"
```

## Task 5: Desktop Guard Verification

**Files:**
- No planned source changes.
- Existing tests: `src/test/tools/collections/ToolInputBounds.test.ts`
- Existing tests: `src/test/tools/collections/WorkspaceSchemaParity.test.ts`
- Existing tests: `src/test/archGuard/ToolFileBoundaries.test.ts`

- [ ] **Step 1: Run desktop schema parity tests**

Run:

```bash
bun test src/test/tools/collections/WorkspaceSchemaParity.test.ts src/test/tools/collections/ToolInputBounds.test.ts
```

Expected: PASS. These tests confirm desktop workspace wrappers still use the same schema objects and still expose model-visible read bounds.

- [ ] **Step 2: Run tool file boundary tests**

Run:

```bash
bun test src/test/archGuard/ToolFileBoundaries.test.ts
```

Expected: PASS. This confirms the `.tool.ts` contract gates still accept the workspace authoring style after the extraction.

- [ ] **Step 3: Run core typecheck**

Run:

```bash
npm --workspace @velaros-ai/core run typecheck
```

Expected: PASS.

- [ ] **Step 4: Run workspace typecheck or build**

Run:

```bash
npm --workspace @velaros-ai/workspace run build
```

Expected: PASS.

- [ ] **Step 5: Commit any verification-only fixture adjustments**

If Task 5 required no source or fixture changes, do not create a commit. If a fixture was intentionally updated in Task 4 and not committed there, run:

```bash
git add packages/workspace/test/fixtures/workspace-tool-schema-contract.json
git commit -m "test: update workspace tool contract fixture"
```

## Task 6: Final Integration Check

**Files:**
- Modify only if a previous step exposed a concrete compile or test failure.

- [ ] **Step 1: Run the focused test suite**

Run:

```bash
bun test src/test/shared/tool-contract/ToolContractDefinition.test.ts src/test/shared/tool-contract/ToolSchemaBundle.test.ts
npm --workspace @velaros-ai/workspace test
bun test src/test/tools/collections/WorkspaceSchemaParity.test.ts src/test/tools/collections/ToolInputBounds.test.ts src/test/archGuard/ToolFileBoundaries.test.ts src/test/archGuard/ToolContractExtraction.test.ts
```

Expected: all commands PASS.

- [ ] **Step 2: Inspect changed files**

Run:

```bash
git status --short
git diff --stat
```

Expected: only files named in this plan are changed, plus any intentional workspace schema fixture update.

- [ ] **Step 3: Confirm package boundary**

Run:

```bash
rg -n "from 'ai'|from \"ai\"|electron|ToolContext" packages/core/src/tool-contract
```

Expected: no matches. This confirms `@velaros-ai/core/tool-contract` remains host-agnostic.

- [ ] **Step 4: Final commit if needed**

If Task 6 produced cleanup changes, commit them:

```bash
git add packages/core packages/workspace src/test/shared/tool-contract
git commit -m "chore: verify global tool contract extraction"
```

If Task 6 produced no changes, leave git history as the task commits.

## Self-Review

Spec coverage:

- Global Tool Contract DSL: Task 1.
- Generic compact schema bundle: Task 2.
- Core export surface: Task 3.
- Workspace first consumer without intentional behavior change: Task 4.
- Existing workspace and desktop gates: Task 5.
- Final verification and host-agnostic boundary: Task 6.

Type consistency:

- The plan uses `ToolContractSpec`, `DefineToolContractInput`, `ToolContractExampleRegistry`, `createToolSchemaBundle`, and `schemaToInputSchema` consistently across tasks.
- Workspace keeps public wrapper names `buildToolDescription`, `defineWorkspaceTool`, `getWorkspaceToolExampleInputs`, `createWorkspaceToolSchemaBundle`, and `schemaToInputSchema`.

Risk controls:

- The old workspace public API remains available.
- Bundle behavior is checked by both new global tests and existing workspace fixture tests.
- Desktop parity tests are run before completion.
