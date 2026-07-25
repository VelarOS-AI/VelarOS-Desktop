# Tool Capability Registry Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Introduce a backend Capability Registry as the authoritative policy directory for tool visibility, capability pages, and future Tool Contract migration while keeping current tool behavior stable.

**Architecture:** Add a read-only registry mirror in `@velaros-ai/agent-runtime`, prove parity with the current `ToolRegistryHelper`, then delegate desktop `ToolRegistry` list/category methods through it. Tool Space keeps its public protocol but starts reading capability page data from the registry instead of rebuilding all page facts in isolation.

**Tech Stack:** TypeScript, Bun test, Zod, existing `@velaros-ai/core` tool category and prompt feature constants.

---

## Scope

This plan implements the tool-management half of [`docs/superpowers/specs/2026-06-02-tool-memory-architecture-leap-design.md`](../specs/2026-06-02-tool-memory-architecture-leap-design.md). It does not change tool names, renderer APIs, memory code, or model-visible Tool Space protocol strings.

## File Structure

- Create `packages/agent-runtime/src/tools/capability-types.ts`: shared capability page, reason, and registry query types.
- Create `packages/agent-runtime/src/tools/capability-registry.ts`: registry mirror and policy query facade over current registered tool maps.
- Modify `packages/agent-runtime/src/tools/index.ts`: export the new registry and types.
- Modify `src/main/tools/ToolRegistry.ts`: instantiate `ToolCapabilityRegistry` and delegate descriptor/category listing.
- Modify `packages/agent-runtime/src/tools/tool-space-resolver.ts`: add a capability-page input path while preserving existing exported functions.
- Create `src/test/tools/utils/ToolCapabilityRegistry.test.ts`: parity tests for the new registry.
- Modify `src/test/tools/ToolRegistry.test.ts`: regression around desktop delegation.

### Task 1: Add A Read-Only Capability Registry Mirror

**Files:**
- Create: `packages/agent-runtime/src/tools/capability-types.ts`
- Create: `packages/agent-runtime/src/tools/capability-registry.ts`
- Modify: `packages/agent-runtime/src/tools/index.ts`
- Test: `src/test/tools/utils/ToolCapabilityRegistry.test.ts`

- [ ] **Step 1: Write the failing registry parity test**

Create `src/test/tools/utils/ToolCapabilityRegistry.test.ts`:

```ts
/**
 * @test-meta
 * title: 工具能力注册表
 * summary: 工具 · 辅助：验证能力注册表镜像当前工具可见性策略。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { z } from 'zod'

import { ToolCapabilityRegistry, ToolRegistryHelper } from '@velaros-ai/agent-runtime'

import { DesktopPromptFeaturePolicy } from '../../../main/agent/PromptFeaturePolicy'
import type { ToolContext, VelaTool } from '../../../main/tools/ToolTypes'
import type { ChatPromptFeatureId, ToolCategoryId, ToolPermission } from '../../../shared/types'

const readableTool: VelaTool<Record<string, never>> = {
  description: 'readable test tool',
  schema: z.object({}),
  permissions: ['fs:read'],
  execute: async () => null,
}

const writeTool: VelaTool<Record<string, never>> = {
  description: 'write test tool',
  schema: z.object({}),
  permissions: ['fs:write'],
  execute: async () => null,
}

function createContext(input: {
  permissions?: ToolPermission[]
  activeCategories?: ToolCategoryId[]
  enabledPromptFeatures?: ChatPromptFeatureId[]
  systemEnabled?: boolean
} = {}): ToolContext {
  const permissions = input.permissions ?? ['fs:read']
  const activeCategories = input.activeCategories
  const enabledPromptFeatures = input.enabledPromptFeatures ?? ['office', 'browser', 'widget']

  return {
    abortSignal: new AbortController().signal,
    log: {} as any,
    windowId: 1,
    sessionId: 'session-1',
    locale: 'zh-CN',
    grantedPermissions: new Set(permissions),
    selectedSkillIds: [],
    browserControlMode: 'code-first',
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => input.systemEnabled ?? true,
    codingSession: {
      hasToolCategoryAccess: () => true,
      isToolCategoryAllowed: () => true,
      hasActiveToolCategoryAccess: (categoryId: ToolCategoryId) =>
        activeCategories ? activeCategories.includes(categoryId) : true,
      hasPromptFeatureAccess: (feature: ChatPromptFeatureId) =>
        enabledPromptFeatures.includes(feature),
      getToolSurfaceProfile: () => 'guided',
    } as any,
    memory: {} as any,
    knowledge: {} as any,
    workspace: {} as any,
    browser: {} as any,
    system: {} as any,
    governance: {} as any,
    activeContext: {} as any,
    conversation: {} as any,
    role: {
      id: 'coder',
      label: 'coder',
      description: 'coder',
      nextAllowedRoles: [],
    },
    execution: null,
    listTools: () => [],
    listToolCategories: () => [],
    getEnabledToolCategories: () => [],
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    query: async () => '',
  } as any
}

test('ToolCapabilityRegistry mirrors ToolRegistryHelper enabled tool filtering', () => {
  const helper = new ToolRegistryHelper(DesktopPromptFeaturePolicy)
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['write_file', { categoryId: 'workspace-edit' as const, tool: writeTool }],
  ])
  const ctx = createContext({
    permissions: ['fs:read'],
    activeCategories: ['workspace-inspect'],
  })

  assert.deepEqual(
    registry.listTools(entries, ctx).map((tool) => tool.name),
    helper.listAvailable(entries, ctx).map((tool) => tool.name)
  )
})

test('ToolCapabilityRegistry returns loadable reasons for non-resident tools', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['write_file', { categoryId: 'workspace-edit' as const, tool: writeTool }],
  ])
  const ctx = createContext({
    permissions: ['fs:read', 'fs:write'],
    activeCategories: ['workspace-inspect'],
  })

  const pages = registry.listCapabilityPages(entries, ctx)
  const writePage = pages.find((page) => page.id === 'tool:write_file')

  assert.equal(writePage?.availability, 'loadable')
  assert.equal(writePage?.schemaState, 'visible')
  assert.equal(writePage?.schemaPolicy, 'preview')
  assert.equal(writePage?.nextAction, 'replace_page')
  assert.ok(writePage?.reasons.some((reason) => reason.layer === 'resident'))
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
bun test src/test/tools/utils/ToolCapabilityRegistry.test.ts
```

Expected: FAIL because `ToolCapabilityRegistry` is not exported from `@velaros-ai/agent-runtime`.

- [ ] **Step 3: Add capability types**

Create `packages/agent-runtime/src/tools/capability-types.ts`:

```ts
import type {
  ToolAvailabilityScope,
  ToolCategoryId,
  ToolDescriptor,
  ToolPermission,
} from '@velaros-ai/core/types'

import type {
  ToolDiscoveryAvailability,
  ToolDiscoveryNextAction,
  ToolDiscoverySchemaState,
} from './discovery-availability'
import type { RegisteredTool, RegistryTool, ToolRegistryContext } from './types'

export type ToolCapabilityPageKind = 'tool' | 'capability' | 'plugin'
export type ToolCapabilitySchemaPolicy = 'full' | 'preview' | 'hidden' | 'none'

export interface ToolCapabilityReason {
  layer:
    | 'catalog'
    | 'system'
    | 'role'
    | 'runtime'
    | 'workspace'
    | 'browser_mode'
    | 'permission'
    | 'capability'
    | 'resident'
    | 'plugin'
    | 'approval'
  code: string
  message: string
  details?: Record<string, unknown>
}

export interface ToolCapabilityPage {
  id: string
  kind: ToolCapabilityPageKind
  name: string
  categoryId: ToolCategoryId
  descriptor?: ToolDescriptor
  permissions: ToolPermission[]
  availability: ToolDiscoveryAvailability
  schemaState: ToolDiscoverySchemaState
  schemaPolicy: ToolCapabilitySchemaPolicy
  nextAction: ToolDiscoveryNextAction
  resident: boolean
  reflectEligible: boolean
  reasons: ToolCapabilityReason[]
}

export type RegisteredToolMap<TTool extends RegistryTool<any> = RegistryTool<any>> = Map<
  string,
  RegisteredTool<TTool>
>

export interface ToolCapabilityRegistryListOptions {
  allowList?: string[]
  scope?: ToolAvailabilityScope
}

export type ToolCapabilityRegistryContext = ToolRegistryContext
```

- [ ] **Step 4: Add the read-only registry mirror**

Create `packages/agent-runtime/src/tools/capability-registry.ts`:

```ts
import {
  nextActionForDiscoveryAvailability,
  resolveToolDiscoveryAvailability,
  schemaStateForDiscoveryAvailability,
} from './discovery-availability'
import { decideToolCategoryAccess } from './access-policy'
import {
  defaultRuntimePromptFeaturePolicy,
  type RuntimePromptFeaturePolicy,
} from './prompt-feature-policy'
import { ToolRegistryHelper } from './registry'
import type {
  RegisteredToolMap,
  ToolCapabilityPage,
  ToolCapabilityRegistryContext,
  ToolCapabilityRegistryListOptions,
  ToolCapabilitySchemaPolicy,
} from './capability-types'
import type { RegistryTool, ToolRegistryContext } from './types'

function schemaPolicyForAvailability(
  availability: ToolCapabilityPage['availability']
): ToolCapabilitySchemaPolicy {
  if (availability === 'visible') return 'full'
  return 'preview'
}

export class ToolCapabilityRegistry {
  private readonly helper: ToolRegistryHelper

  constructor(
    promptFeaturePolicy: RuntimePromptFeaturePolicy = defaultRuntimePromptFeaturePolicy
  ) {
    this.helper = new ToolRegistryHelper(promptFeaturePolicy)
  }

  public listTools<TContext extends ToolRegistryContext, TTool extends RegistryTool<TContext>>(
    registry: RegisteredToolMap<TTool>,
    ctx: TContext,
    options: ToolCapabilityRegistryListOptions = {}
  ) {
    return this.helper.listAvailable(registry, ctx, options.allowList, options.scope ?? 'enabled')
  }

  public listCategories<TContext extends ToolRegistryContext, TTool extends RegistryTool<TContext>>(
    registry: RegisteredToolMap<TTool>,
    ctx: TContext,
    options: ToolCapabilityRegistryListOptions = {}
  ) {
    return this.helper.listCategories(registry, ctx, options.allowList, options.scope ?? 'enabled')
  }

  public listCapabilityPages<
    TContext extends ToolCapabilityRegistryContext,
    TTool extends RegistryTool<TContext>,
  >(registry: RegisteredToolMap<TTool>, ctx: TContext): ToolCapabilityPage[] {
    const visibleNames = new Set(this.listTools(registry, ctx).map((tool) => tool.name))

    return [...registry.entries()].map(([name, entry]) => {
      const descriptor = this.helper
        .listAvailable(new Map([[name, entry]]), ctx, undefined, 'all')
        .first
      const categoryEnabled = ctx.codingSession.hasToolCategoryAccess(entry.categoryId)
      const categoryAllowed = ctx.codingSession.isToolCategoryAllowed(entry.categoryId)
      const categoryAccess = decideToolCategoryAccess(entry.categoryId, {
        roleId: ctx.role.id,
        browserModeActive: ctx.isBrowserModeActive(),
        hasWorkspaceRoot: ctx.hasWorkspaceRoot(),
      })
      const active = ctx.codingSession.hasActiveToolCategoryAccess(entry.categoryId)
      const permissionAllowed = entry.tool.permissions.every((permission) =>
        ctx.grantedPermissions.has(permission)
      )
      const systemEnabled = ctx.isToolSystemEnabled(name)
      const runtimeAvailable = entry.tool.isAvailable ? entry.tool.isAvailable(ctx) : true
      const visible = visibleNames.has(name)
      const availability = resolveToolDiscoveryAvailability({
        categoryId: entry.categoryId,
        categoryEnabled,
        categoryAllowed,
        categoryAccessAllowed: categoryAccess.allowed,
        categoryUnavailableReason: categoryAccess.reason,
        pluginBacked: false,
        hasRuntimeAvailableTool: runtimeAvailable,
        requiresApproval: false,
        systemEnabled,
        visible,
        runtimeAvailable,
        hasMissingPermissions: !permissionAllowed,
      })

      return {
        id: `tool:${name}`,
        kind: 'tool',
        name,
        categoryId: entry.categoryId,
        descriptor,
        permissions: entry.tool.permissions,
        availability,
        schemaState: schemaStateForDiscoveryAvailability(availability),
        schemaPolicy: schemaPolicyForAvailability(availability),
        nextAction: nextActionForDiscoveryAvailability(availability),
        resident: visible,
        reflectEligible: availability === 'visible' || availability === 'loadable',
        reasons: [
          ...(!active
            ? [
                {
                  layer: 'resident' as const,
                  code: 'inactive-category',
                  message: 'Tool category is enabled but not resident for this turn.',
                },
              ]
            : []),
          ...(!permissionAllowed
            ? [
                {
                  layer: 'permission' as const,
                  code: 'missing-permission',
                  message: 'Tool permissions are not granted in this context.',
                },
              ]
            : []),
          ...(!systemEnabled
            ? [
                {
                  layer: 'system' as const,
                  code: 'system-disabled',
                  message: 'Tool is disabled by system settings.',
                },
              ]
            : []),
          ...(!runtimeAvailable
            ? [
                {
                  layer: 'runtime' as const,
                  code: 'runtime-unavailable',
                  message: 'Tool runtime availability hook returned false.',
                },
              ]
            : []),
        ],
      }
    })
  }
}
```

- [ ] **Step 5: Export the registry**

Modify `packages/agent-runtime/src/tools/index.ts`:

```ts
export {
  ToolCapabilityRegistry,
} from './capability-registry'
export type {
  RegisteredToolMap,
  ToolCapabilityPage,
  ToolCapabilityPageKind,
  ToolCapabilityReason,
  ToolCapabilityRegistryContext,
  ToolCapabilityRegistryListOptions,
  ToolCapabilitySchemaPolicy,
} from './capability-types'
```

Place these exports near the existing tool registry exports.

- [ ] **Step 6: Run the registry parity test**

Run:

```bash
bun test src/test/tools/utils/ToolCapabilityRegistry.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit Task 1**

Run:

```bash
git add packages/agent-runtime/src/tools/capability-types.ts packages/agent-runtime/src/tools/capability-registry.ts packages/agent-runtime/src/tools/index.ts src/test/tools/utils/ToolCapabilityRegistry.test.ts
git commit -m "feat: add tool capability registry mirror"
```

### Task 2: Delegate Desktop ToolRegistry Listing To Capability Registry

**Files:**
- Modify: `src/main/tools/ToolRegistry.ts`
- Test: `src/test/tools/ToolRegistry.test.ts`

- [ ] **Step 1: Add a failing delegation regression**

Append this test to `src/test/tools/ToolRegistry.test.ts`:

```ts
test('ToolRegistry delegates visible descriptor listing through capability registry', () => {
  const registry = new ToolRegistry()
  registry.register('visible_tool', visibleTool, 'general')

  const descriptors = registry.listAvailable(createToolContext())

  assert.deepEqual(
    descriptors.map((descriptor) => descriptor.name),
    ['visible_tool']
  )
  assert.equal(descriptors[0]?.systemEnabled, true)
  assert.equal(descriptors[0]?.registrationStatus, 'active')
})
```

- [ ] **Step 2: Run the focused test before changing production code**

Run:

```bash
bun test src/test/tools/ToolRegistry.test.ts
```

Expected: PASS before delegation; this confirms the current behavior that must be preserved.

- [ ] **Step 3: Instantiate the new registry facade**

Modify the imports in `src/main/tools/ToolRegistry.ts`:

```ts
import {
  type RegisteredTool,
  ToolCapabilityRegistry,
  ToolRegistryHelper,
} from '@velaros-ai/agent-runtime'
```

Add the field near the existing helper:

```ts
private readonly capabilities = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
```

- [ ] **Step 4: Delegate descriptor and category methods**

Replace `listAvailable` in `src/main/tools/ToolRegistry.ts` with:

```ts
public listAvailable(
  ctx: ToolContext,
  allowList?: string[],
  scope: ToolAvailabilityScope = 'enabled'
): ToolDescriptor[] {
  return this.capabilities
    .listTools(this.registry, ctx, { allowList, scope })
    .map((descriptor) => this.structureDescriptorDescription(descriptor))
}
```

Replace `listCategories` with:

```ts
public listCategories(
  ctx: ToolContext,
  allowList?: string[],
  scope: ToolAvailabilityScope = 'enabled'
): ToolCategoryOverview[] {
  return this.capabilities.listCategories(this.registry, ctx, { allowList, scope }).map((entry) => ({
    ...entry,
    tools: entry.tools.map((descriptor) => this.structureDescriptorDescription(descriptor)),
  }))
}
```

Leave `toAiTools`, `estimateToolsSerializedChars`, and schema methods on the current helper path for this task. They are delegated in a later task because they also involve surface selection and prompt cache behavior.

- [ ] **Step 5: Run focused registry tests**

Run:

```bash
bun test src/test/tools/ToolRegistry.test.ts src/test/tools/utils/ToolCapabilityRegistry.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit Task 2**

Run:

```bash
git add src/main/tools/ToolRegistry.ts src/test/tools/ToolRegistry.test.ts
git commit -m "refactor: delegate tool descriptor listing"
```

### Task 3: Add Capability Pages To Tool Space Without Changing Protocol Output

**Files:**
- Modify: `packages/agent-runtime/src/tools/capability-registry.ts`
- Modify: `packages/agent-runtime/src/tools/tool-space-resolver.ts`
- Test: `src/test/tools/utils/ToolCapabilityRegistry.test.ts`

- [ ] **Step 1: Add a page parity test**

Append this test to `src/test/tools/utils/ToolCapabilityRegistry.test.ts`:

```ts
test('ToolCapabilityRegistry capability pages expose stable Tool Space page ids', () => {
  const registry = new ToolCapabilityRegistry(DesktopPromptFeaturePolicy)
  const entries = new Map([
    ['read_file', { categoryId: 'workspace-inspect' as const, tool: readableTool }],
    ['write_file', { categoryId: 'workspace-edit' as const, tool: writeTool }],
  ])
  const pages = registry.listCapabilityPages(entries, createContext({
    permissions: ['fs:read'],
    activeCategories: ['workspace-inspect'],
  }))

  assert.deepEqual(
    pages.map((page) => page.id).sort(),
    ['tool:read_file', 'tool:write_file']
  )
  assert.equal(pages.find((page) => page.id === 'tool:read_file')?.resident, true)
  assert.equal(pages.find((page) => page.id === 'tool:write_file')?.resident, false)
})
```

- [ ] **Step 2: Run the capability registry tests**

Run:

```bash
bun test src/test/tools/utils/ToolCapabilityRegistry.test.ts
```

Expected: PASS after Task 1 implementation. This locks the page shape before the Tool Space adapter starts consuming it.

- [ ] **Step 3: Add a converter from capability pages to Tool Space page fragments**

Modify `packages/agent-runtime/src/tools/tool-space-resolver.ts` by importing the page type:

```ts
import type { ToolCapabilityPage } from './capability-types'
```

Add this function above `buildToolSpacePages`:

```ts
export function buildToolSpacePagesFromCapabilities(
  pages: ToolCapabilityPage[]
): ToolSpacePage[] {
  return pages.map((page) => {
    const descriptor = page.descriptor
    const parts = descriptor
      ? parseStructuredToolDescription(descriptor.description)
      : null
    return {
      id: page.id,
      kind: 'tool',
      name: page.name,
      categoryId: page.categoryId,
      summary: normalizeDescription(parts?.description ?? descriptor?.description ?? page.name),
      suitable: parts?.suitable ?? [],
      forbidden: parts?.forbidden ?? [],
      aliases: descriptor ? aliasesForTool(descriptor) : [page.name],
      searchHints: descriptor
        ? searchHintsForTool({
            tool: descriptor,
            categoryId: page.categoryId,
            descriptionParts: parts,
          })
        : [page.name, page.categoryId],
      permissions: page.permissions,
      risk: descriptor ? riskForTool(descriptor) : 'none',
      availability: page.availability,
      schemaState: page.schemaState,
      schemaPolicy: page.schemaPolicy === 'full' ? 'full' : page.schemaPolicy === 'preview' ? 'preview' : 'hidden',
      nextAction: page.nextAction,
      resident: page.resident,
      reflectEligible: page.reflectEligible && !(descriptor && isReflectionBlockedTool(descriptor)),
      reasons: page.reasons,
      description: descriptor?.description,
    }
  })
}
```

- [ ] **Step 4: Export the converter**

Modify `packages/agent-runtime/src/tools/index.ts` in the Tool Space export block:

```ts
export {
  buildPluginEntries,
  buildToolSpaceCategoryFilter,
  buildToolSpacePages,
  buildToolSpacePagesFromCapabilities,
  isPluginBackedToolCategory,
  isPromptFeatureEffectivelyEnabled,
  isReflectEligibleToolSpacePage,
  matchReasonForToolSpacePage,
  PluginBackedToolCategoryIds,
  PluginFeatureDescriptions,
  ToolSpacePageKindValues,
} from './tool-space-resolver'
```

- [ ] **Step 5: Run Tool Space related tests**

Run:

```bash
bun test src/test/tools/utils/ToolCapabilityRegistry.test.ts src/test/tools/collections/BuiltinTools.test.ts src/test/services/agent/TurnRunnerSubAgentTools.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit Task 3**

Run:

```bash
git add packages/agent-runtime/src/tools/capability-registry.ts packages/agent-runtime/src/tools/tool-space-resolver.ts packages/agent-runtime/src/tools/index.ts src/test/tools/utils/ToolCapabilityRegistry.test.ts
git commit -m "refactor: expose tool space pages from capabilities"
```

### Task 4: Document And Guard The New Tool Boundary

**Files:**
- Modify: `docs/modules/tools.md`
- Modify: `docs/architecture-map.md`
- Test: `src/test/archGuard/ToolContractExtraction.test.ts`

- [ ] **Step 1: Add an architecture guard for the new files**

Append this test to `src/test/archGuard/ToolContractExtraction.test.ts`:

```ts
test('tool capability registry lives in agent-runtime and stays host agnostic', async () => {
  const files = [
    'packages/agent-runtime/src/tools/capability-registry.ts',
    'packages/agent-runtime/src/tools/capability-types.ts',
  ]

  for (const file of files) {
    const source = await Bun.file(file).text()
    assert.doesNotMatch(source, /src\/main|electron|@shared\/logger/)
  }
})
```

- [ ] **Step 2: Run the guard to verify it fails if imports leak**

Run:

```bash
bun test src/test/archGuard/ToolContractExtraction.test.ts
```

Expected: PASS with the current implementation.

- [ ] **Step 3: Update module docs**

In `docs/modules/tools.md`, add this subsection after “统一配置源头”:

```md
## Capability Registry

工具系统的后端能力目录由 `packages/agent-runtime/src/tools/capability-registry.ts` 维护。它是注册表之上的只读策略视图，负责把工具、类别、插件能力、可见性、驻留状态和不可用原因整理成统一 capability/page 数据。

`src/main/tools/ToolRegistry.ts` 仍负责 provider 生命周期、override/restore 和 runtime tool lookup；模型可见性、类别概览和 Tool Space page 数据优先通过 Capability Registry 派生。
```

- [ ] **Step 4: Update architecture map**

In `docs/architecture-map.md`, add this line in the backend/module area that lists tool runtime files:

```md
- Tool capability policy directory: `packages/agent-runtime/src/tools/capability-registry.ts`
```

- [ ] **Step 5: Run documentation and architecture checks**

Run:

```bash
bun test src/test/archGuard/ToolContractExtraction.test.ts
bun run scripts:run check:architecture
```

Expected: both commands PASS.

- [ ] **Step 6: Commit Task 4**

Run:

```bash
git add docs/modules/tools.md docs/architecture-map.md src/test/archGuard/ToolContractExtraction.test.ts
git commit -m "docs: document tool capability registry"
```

## Final Verification

- [ ] Run focused tests:

```bash
bun test src/test/tools/utils/ToolCapabilityRegistry.test.ts src/test/tools/ToolRegistry.test.ts src/test/tools/ToolCollections.test.ts src/test/tools/collections/BuiltinTools.test.ts
```

Expected: PASS.

- [ ] Run typecheck:

```bash
bun run scripts:run typecheck:node
```

Expected: PASS.

- [ ] Run architecture check:

```bash
bun run scripts:run check:architecture
```

Expected: PASS.
