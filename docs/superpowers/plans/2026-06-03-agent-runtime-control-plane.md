# Agent Runtime Control Plane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Introduce an `AgentRunPlan` control plane that wraps current SoloLoop tool/context/prompt/recovery decisions without changing external behavior, then moves policy side effects behind a single plan application path.

**Architecture:** Add a focused `packages/agent-runtime/src/agent/control-plane/**` module. Start with pure types, intent classification, context/recovery planning, and capability planning that reuse existing helpers. Then update `SoloLoop` to build and apply the plan while keeping existing tests green.

**Tech Stack:** TypeScript, Bun test, AI SDK `ModelMessage`, existing `SoloStreamLoop`, `RunProfile`, `ContextMemoryBudgetGovernor`, `ToolSpaceBootstrapPlanner`, and workspace/tool category constants.

---

## File Structure

- Create `packages/agent-runtime/src/agent/control-plane/AgentRunPlan.ts`
  - Shared plan interfaces: runtime, intent, context, prompt, capability, recovery, verification.
- Create `packages/agent-runtime/src/agent/control-plane/AgentRunPlanLedger.ts`
  - Small helper for building typed ledger entries.
- Create `packages/agent-runtime/src/agent/control-plane/IntentPlanner.ts`
  - Conservative request classifier. This is the future replacement for bootstrap-specific regexes.
- Create `packages/agent-runtime/src/agent/control-plane/ContextRunPlanner.ts`
  - Wraps `ContextMemoryBudgetGovernor.allocate` and exposes the `tool-schemas` char budget.
- Create `packages/agent-runtime/src/agent/control-plane/RecoveryRunPlanner.ts`
  - Builds deterministic ignored-discovery and context-overflow recovery policy.
- Create `packages/agent-runtime/src/agent/control-plane/CapabilityRunPlanner.ts`
  - Wraps current category recovery, protected tool selection, bootstrap planning, and run-profile tool exposure.
- Create `packages/agent-runtime/src/agent/control-plane/AgentRunPlanner.ts`
  - Orchestrates the sub-planners into one `AgentRunPlan`.
- Create `packages/agent-runtime/src/agent/control-plane/index.ts`
  - Exports the control-plane API.
- Modify `packages/agent-runtime/src/agent/SoloLoop.ts`
  - Use `AgentRunPlanner` and apply plan outputs.
- Modify `packages/agent-runtime/src/agent/index.ts`
  - Re-export the control-plane module.
- Add tests under `src/test/main/agent/control-plane/**`.
- Update existing tests:
  - `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`
  - `src/test/main/agent/ToolSpaceBootstrapPlanner.test.ts` only if bootstrap logic is folded later.

---

### Task 1: Add Control-Plane Types And Ledger

**Files:**
- Create: `packages/agent-runtime/src/agent/control-plane/AgentRunPlan.ts`
- Create: `packages/agent-runtime/src/agent/control-plane/AgentRunPlanLedger.ts`
- Create: `packages/agent-runtime/src/agent/control-plane/index.ts`
- Modify: `packages/agent-runtime/src/agent/index.ts`
- Test: `src/test/main/agent/control-plane/AgentRunPlanLedger.test.ts`

- [x] **Step 1: Write the failing ledger test**

Create `src/test/main/agent/control-plane/AgentRunPlanLedger.test.ts`:

```ts
/**
 * @test-meta
 * title: Agent runtime control-plane ledger
 * summary: 主进程 · 智能体：验证控制面 ledger 记录稳定 reason 和 details。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createAgentRunPlanLedgerEntry } from '@velaros-ai/agent-runtime'

test('createAgentRunPlanLedgerEntry builds stable entries', () => {
  const entry = createAgentRunPlanLedgerEntry({
    source: 'capability',
    action: 'force-discovery',
    reason: 'workspace request requires page-table lookup',
    details: { toolName: 'tool_find' },
  })

  assert.equal(entry.source, 'capability')
  assert.equal(entry.action, 'force-discovery')
  assert.equal(entry.reason, 'workspace request requires page-table lookup')
  assert.deepEqual(entry.details, { toolName: 'tool_find' })
  assert.match(entry.id, /^capability:force-discovery:/)
})
```

- [x] **Step 2: Run the test and verify it fails**

Run:

```bash
bun test src/test/main/agent/control-plane/AgentRunPlanLedger.test.ts
```

Expected: FAIL because `createAgentRunPlanLedgerEntry` is not exported.

- [x] **Step 3: Add `AgentRunPlan.ts`**

Create `packages/agent-runtime/src/agent/control-plane/AgentRunPlan.ts`:

```ts
import type { ModelMessage } from 'ai'

import type {
  ChatProviderId,
  ModelRequestOptions,
  RunProfileId,
  ToolCategoryId,
  ToolDescriptor,
} from '@velaros-ai/core/types'

import type { ContextMemoryBudgetAllocation } from '../context'
import type { ContextDegradeAction } from '../ContextDegradeLadder'
import type { ProviderRequestPressureKind } from '../context'
import type { ToolSpaceBootstrapState } from '../ToolSpaceBootstrapPlanner'

export type AgentIntentDomain =
  | 'workspace'
  | 'browser'
  | 'office'
  | 'web'
  | 'memory'
  | 'system'
  | 'unknown'

export interface AgentIntentPlan {
  latestUserText: string
  domains: AgentIntentDomain[]
  complexity: 'low' | 'single-domain' | 'multi-domain'
  confidence: 'low' | 'medium' | 'high'
  requiresEvidence: boolean
  requiresWorkspaceRead: boolean
  requiresToolDiscovery: boolean
  requiresMutation: boolean
  requiresVerification: boolean
}

export interface AgentRuntimePlan {
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  runProfile: RunProfileId
  runProfileReason: string
  modelRequestOptions?: ModelRequestOptions
}

export interface ToolPageFault {
  toolName: string
  categoryId?: ToolCategoryId
  reason: 'schema-budget' | 'role-boundary' | 'permission' | 'runtime-unavailable'
  recoveryHint: 'page-out-other-tools' | 'request-approval' | 'request-user-action' | 'stop'
}

export interface CapabilityRunPlan {
  requestedCategories: ToolCategoryId[]
  enabledCategories: ToolCategoryId[]
  protectedToolNames: string[]
  baseAllowedToolNames: string[]
  residentToolNames: string[]
  droppedToolNames: string[]
  forcedToolChoice?: { type: 'tool'; toolName: string }
  pageFaults: ToolPageFault[]
  bootstrapState: ToolSpaceBootstrapState
  bootstrapReminder?: string
}

export interface ContextRunPlan {
  contextWindow: number
  usableContextWindow: number
  zoneAllocation: ContextMemoryBudgetAllocation
  toolSchemaCharBudget: number
  expectedInputTokens?: number
  payloadPolicy: 'inline' | 'reference-large' | 'dedupe-and-reference'
  pressure: ProviderRequestPressureKind
}

export interface PromptRunPlan {
  runProfile: RunProfileId
  promptBudget?: { profile: RunProfileId; maxChars: number }
  internalReminders: Array<{
    id: string
    phase: 'before-model' | 'after-tool' | 'finishing'
    reason: string
    text: string
    dedupeKey?: string
  }>
}

export interface RecoveryRunPlan {
  ignoredToolChoice: {
    enabled: boolean
    maxRetries: number
    fallbackReminderId?: string
  }
  contextOverflow: {
    ladder: ContextDegradeAction[]
  }
  missingCapability: {
    action: 'discover' | 'read-page' | 'request-user-action' | 'stop'
  }
  staleEvidence: {
    action: 'reread-workspace' | 'none'
  }
}

export interface VerificationRunPlan {
  evidenceRequired: boolean
  minimumActions: Array<'read-workspace' | 'inspect-diff' | 'run-targeted-tests'>
  finishingGate: 'none' | 'remind' | 'auto-verify'
}

export type AgentRunPlanLedgerSource =
  | 'intent'
  | 'capability'
  | 'context'
  | 'prompt'
  | 'recovery'
  | 'verification'

export interface AgentRunPlanLedgerEntry {
  id: string
  source: AgentRunPlanLedgerSource
  action: string
  reason: string
  details?: Record<string, unknown>
}

export interface AgentRunPlan {
  id: string
  turn: number
  intent: AgentIntentPlan
  runtime: AgentRuntimePlan
  capabilities: CapabilityRunPlan
  context: ContextRunPlan
  prompt: PromptRunPlan
  recovery: RecoveryRunPlan
  verification: VerificationRunPlan
  ledger: AgentRunPlanLedgerEntry[]
}

export interface AgentRunPlannerInput<TToolContext = unknown> {
  turn: number
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileId
  toolContext: TToolContext
  roleAllowedTools: string[]
  configuredTools?: string[]
  toolDescriptors?: ToolDescriptor[]
}
```

- [x] **Step 4: Add `AgentRunPlanLedger.ts`**

Create `packages/agent-runtime/src/agent/control-plane/AgentRunPlanLedger.ts`:

```ts
import type { AgentRunPlanLedgerEntry, AgentRunPlanLedgerSource } from './AgentRunPlan'

let nextLedgerEntryId = 0

export function createAgentRunPlanLedgerEntry(input: {
  source: AgentRunPlanLedgerSource
  action: string
  reason: string
  details?: Record<string, unknown>
}): AgentRunPlanLedgerEntry {
  nextLedgerEntryId += 1
  return {
    id: `${input.source}:${input.action}:${nextLedgerEntryId}`,
    source: input.source,
    action: input.action,
    reason: input.reason,
    details: input.details,
  }
}
```

- [x] **Step 5: Export the control-plane API**

Create `packages/agent-runtime/src/agent/control-plane/index.ts`:

```ts
export type {
  AgentIntentDomain,
  AgentIntentPlan,
  AgentRunPlan,
  AgentRunPlanLedgerEntry,
  AgentRunPlanLedgerSource,
  AgentRunPlannerInput,
  AgentRuntimePlan,
  CapabilityRunPlan,
  ContextRunPlan,
  PromptRunPlan,
  RecoveryRunPlan,
  ToolPageFault,
  VerificationRunPlan,
} from './AgentRunPlan'
export { createAgentRunPlanLedgerEntry } from './AgentRunPlanLedger'
```

Modify `packages/agent-runtime/src/agent/index.ts`:

```ts
export * from './control-plane'
```

Place this near the other `export *` module exports.

- [x] **Step 6: Run the ledger test**

Run:

```bash
bun test src/test/main/agent/control-plane/AgentRunPlanLedger.test.ts
```

Expected: PASS.

- [x] **Step 7: Run node typecheck**

Run:

```bash
PATH="$PWD/node_modules/.bin:$PATH" bun run scripts:run typecheck:node
```

Expected: PASS.

- [x] **Step 8: Commit**

```bash
git add packages/agent-runtime/src/agent/control-plane/AgentRunPlan.ts \
  packages/agent-runtime/src/agent/control-plane/AgentRunPlanLedger.ts \
  packages/agent-runtime/src/agent/control-plane/index.ts \
  packages/agent-runtime/src/agent/index.ts \
  src/test/main/agent/control-plane/AgentRunPlanLedger.test.ts
git commit -m "refactor: add agent run plan types"
```

---

### Task 2: Add Intent Planner

**Files:**
- Create: `packages/agent-runtime/src/agent/control-plane/IntentPlanner.ts`
- Modify: `packages/agent-runtime/src/agent/control-plane/index.ts`
- Test: `src/test/main/agent/control-plane/IntentPlanner.test.ts`

- [x] **Step 1: Write the failing intent tests**

Create `src/test/main/agent/control-plane/IntentPlanner.test.ts`:

```ts
/**
 * @test-meta
 * title: Agent runtime intent planner
 * summary: 主进程 · 智能体：验证控制面从用户请求中提取保守 intent。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { planAgentIntent } from '@velaros-ai/agent-runtime'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

test('planAgentIntent treats greetings as low complexity', () => {
  const intent = planAgentIntent({ messages: [user('你好')] })

  assert.equal(intent.complexity, 'low')
  assert.equal(intent.confidence, 'low')
  assert.deepEqual(intent.domains, [])
  assert.equal(intent.requiresToolDiscovery, false)
})

test('planAgentIntent requires workspace evidence for code reading', () => {
  const intent = planAgentIntent({ messages: [user('去读代码，根据当前系统实现判断')] })

  assert.deepEqual(intent.domains, ['workspace'])
  assert.equal(intent.complexity, 'single-domain')
  assert.equal(intent.requiresEvidence, true)
  assert.equal(intent.requiresWorkspaceRead, true)
  assert.equal(intent.requiresToolDiscovery, true)
})

test('planAgentIntent requires mutation and verification for fixes', () => {
  const intent = planAgentIntent({ messages: [user('修一下这个 bug，然后跑测试验证')] })

  assert.deepEqual(intent.domains, ['workspace'])
  assert.equal(intent.requiresMutation, true)
  assert.equal(intent.requiresVerification, true)
})

test('planAgentIntent marks browser and office request as multi-domain', () => {
  const intent = planAgentIntent({
    messages: [user('打开 localhost:3000 检查页面，然后生成一个 PPT 保存到项目里')],
  })

  assert.deepEqual(intent.domains.sort(), ['browser', 'office', 'workspace'])
  assert.equal(intent.complexity, 'multi-domain')
  assert.equal(intent.requiresToolDiscovery, true)
})
```

- [x] **Step 2: Run the tests and verify they fail**

Run:

```bash
bun test src/test/main/agent/control-plane/IntentPlanner.test.ts
```

Expected: FAIL because `planAgentIntent` does not exist.

- [x] **Step 3: Implement `IntentPlanner.ts`**

Create `packages/agent-runtime/src/agent/control-plane/IntentPlanner.ts`:

```ts
import type { ModelMessage } from 'ai'

import type { AgentIntentDomain, AgentIntentPlan } from './AgentRunPlan'
import { createAgentRunPlanLedgerEntry } from './AgentRunPlanLedger'

const GreetingOnlyPattern =
  /^(你好|您好|嗨|哈喽|hello|hi|hey|早上好|晚上好|下午好)[!！。.\s]*$/i
const WorkspaceInspectPattern =
  /(读代码|看代码|去读|源码|当前实现|系统实现|代码|文件|仓库|repo|repository|source|implementation|read\s+code|inspect\s+code)/i
const WorkspaceEditPattern =
  /(修一下|修复|改一下|修改|实现一下|帮我实现|重构|补一下|bug|保存到项目|保存到工作区|写入项目|写入工作区|fix|change|implement|refactor|patch)/i
const WorkspaceExecutePattern =
  /(跑测试|验证|执行命令|命令|终端|typecheck|test|verify|run\s+test|command)/i
const BrowserPattern =
  /(localhost|https?:\/\/|网页|网站|浏览器|页面|截图|点击|打开链接|访问|browser|webpage|website|screenshot|click|visit|open\s+.+url)/i
const OfficePattern =
  /(ppt|powerpoint|演示文稿|word|docx|excel|xlsx|表格|pdf|幻灯片|presentation|spreadsheet|document)/i
const WebKnowledgePattern =
  /(联网|网页搜索|网上|最新|新闻|资料|web\s*search|latest|news|search\s+the\s+web)/i
const MemoryKnowledgePattern = /(记忆|知识库|知识|memory|knowledge)/i

export interface PlanAgentIntentInput {
  messages: ModelMessage[]
}

function normalizeIntentText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function extractLatestUserText(messages: readonly ModelMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'user') {
      continue
    }
    if (typeof message.content === 'string') {
      return message.content
    }
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) =>
          part && typeof part === 'object' && 'text' in part && typeof part.text === 'string'
            ? part.text
            : ''
        )
        .join('\n')
    }
  }
  return ''
}

function pushDomain(domains: AgentIntentDomain[], domain: AgentIntentDomain): void {
  if (!domains.includes(domain)) {
    domains.push(domain)
  }
}

export function planAgentIntent(input: PlanAgentIntentInput): AgentIntentPlan {
  const latestUserText = normalizeIntentText(extractLatestUserText(input.messages))
  const domains: AgentIntentDomain[] = []

  if (!latestUserText || GreetingOnlyPattern.test(latestUserText)) {
    return {
      latestUserText,
      domains,
      complexity: 'low',
      confidence: 'low',
      requiresEvidence: false,
      requiresWorkspaceRead: false,
      requiresToolDiscovery: false,
      requiresMutation: false,
      requiresVerification: false,
    }
  }

  const requiresWorkspaceRead = WorkspaceInspectPattern.test(latestUserText)
  const requiresMutation = WorkspaceEditPattern.test(latestUserText)
  const requiresVerification = WorkspaceExecutePattern.test(latestUserText) || requiresMutation

  if (requiresWorkspaceRead || requiresMutation || requiresVerification) {
    pushDomain(domains, 'workspace')
  }
  if (BrowserPattern.test(latestUserText)) {
    pushDomain(domains, 'browser')
  }
  if (OfficePattern.test(latestUserText)) {
    pushDomain(domains, 'office')
  }
  if (WebKnowledgePattern.test(latestUserText)) {
    pushDomain(domains, 'web')
  }
  if (MemoryKnowledgePattern.test(latestUserText)) {
    pushDomain(domains, 'memory')
  }

  const complexity =
    domains.length === 0 ? 'low' : domains.length === 1 ? 'single-domain' : 'multi-domain'

  return {
    latestUserText,
    domains,
    complexity,
    confidence: domains.length === 0 ? 'low' : 'medium',
    requiresEvidence: requiresWorkspaceRead || requiresMutation || requiresVerification,
    requiresWorkspaceRead: requiresWorkspaceRead || requiresMutation || requiresVerification,
    requiresToolDiscovery: domains.length > 0,
    requiresMutation,
    requiresVerification,
  }
}

export function buildIntentLedger(intent: AgentIntentPlan) {
  return [
    createAgentRunPlanLedgerEntry({
      source: 'intent',
      action: 'classify',
      reason: intent.requiresToolDiscovery
        ? 'latest user request requires capability planning'
        : 'latest user request does not require tool discovery',
      details: {
        domains: intent.domains,
        complexity: intent.complexity,
        confidence: intent.confidence,
      },
    }),
  ]
}
```

- [x] **Step 4: Export intent planner**

Modify `packages/agent-runtime/src/agent/control-plane/index.ts`:

```ts
export type { PlanAgentIntentInput } from './IntentPlanner'
export { buildIntentLedger, planAgentIntent } from './IntentPlanner'
```

- [x] **Step 5: Run intent tests**

Run:

```bash
bun test src/test/main/agent/control-plane/IntentPlanner.test.ts
```

Expected: PASS.

- [x] **Step 6: Run bootstrap regression tests**

Run:

```bash
bun test src/test/main/agent/ToolSpaceBootstrapPlanner.test.ts
```

Expected: PASS. This confirms the new intent planner has not changed the current bootstrap behavior yet.

- [x] **Step 7: Commit**

```bash
git add packages/agent-runtime/src/agent/control-plane/IntentPlanner.ts \
  packages/agent-runtime/src/agent/control-plane/index.ts \
  src/test/main/agent/control-plane/IntentPlanner.test.ts
git commit -m "refactor: add agent intent planner"
```

---

### Task 3: Add Context And Recovery Planners

**Files:**
- Create: `packages/agent-runtime/src/agent/control-plane/ContextRunPlanner.ts`
- Create: `packages/agent-runtime/src/agent/control-plane/RecoveryRunPlanner.ts`
- Modify: `packages/agent-runtime/src/agent/control-plane/index.ts`
- Test: `src/test/main/agent/control-plane/ContextRecoveryPlanner.test.ts`

- [x] **Step 1: Write the failing tests**

Create `src/test/main/agent/control-plane/ContextRecoveryPlanner.test.ts`:

```ts
/**
 * @test-meta
 * title: Agent runtime context and recovery planners
 * summary: 主进程 · 智能体：验证控制面统一 ContextOS 预算和恢复策略。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { planContextRun, planRecoveryRun } from '@velaros-ai/agent-runtime'

test('planContextRun exposes tool-schemas char budget from ContextOS allocation', () => {
  const context = planContextRun({
    model: 'gpt-test',
    contextWindow: 200_000,
    toolSchemaChars: {},
  })

  assert.equal(context.contextWindow, 200_000)
  assert.ok(context.usableContextWindow > 0)
  assert.ok(context.toolSchemaCharBudget > 0)
  assert.equal(context.payloadPolicy, 'dedupe-and-reference')
  assert.equal(context.pressure, 'none')
})

test('planRecoveryRun gives solo context overflow a deterministic ladder', () => {
  const recovery = planRecoveryRun({ forcedToolChoice: { type: 'tool', toolName: 'tool_find' } })

  assert.equal(recovery.ignoredToolChoice.enabled, true)
  assert.equal(recovery.ignoredToolChoice.maxRetries, 1)
  assert.deepEqual(
    recovery.contextOverflow.ladder.map((entry) => entry.kind),
    ['semantic-compact', 'compact-soft', 'compact-hard', 'narrow-tools', 'drop-history', 'surrender']
  )
})

test('planRecoveryRun disables ignored-tool retry without a forced tool', () => {
  const recovery = planRecoveryRun({ forcedToolChoice: undefined })

  assert.equal(recovery.ignoredToolChoice.enabled, false)
  assert.equal(recovery.ignoredToolChoice.maxRetries, 0)
})
```

- [x] **Step 2: Run the tests and verify they fail**

Run:

```bash
bun test src/test/main/agent/control-plane/ContextRecoveryPlanner.test.ts
```

Expected: FAIL because `planContextRun` and `planRecoveryRun` do not exist.

- [x] **Step 3: Implement `ContextRunPlanner.ts`**

Create `packages/agent-runtime/src/agent/control-plane/ContextRunPlanner.ts`:

```ts
import { resolveModelContextWindow } from '@velaros-ai/core/constants/chat'

import { ContextMemoryBudgetGovernor } from '../context'
import type { ContextRunPlan } from './AgentRunPlan'

export interface PlanContextRunInput {
  model: string
  contextWindow?: number
  toolSchemaChars?: Readonly<Record<string, number>>
}

export function planContextRun(input: PlanContextRunInput): ContextRunPlan {
  const contextWindow = input.contextWindow ?? resolveModelContextWindow(input.model)
  const zoneAllocation = ContextMemoryBudgetGovernor.allocate({
    contextWindow,
    ledger: [],
  })

  return {
    contextWindow,
    usableContextWindow: zoneAllocation.usableContextWindow,
    zoneAllocation,
    toolSchemaCharBudget: ContextMemoryBudgetGovernor.resolveZoneCharBudget(
      zoneAllocation,
      'tool-schemas'
    ),
    payloadPolicy: 'dedupe-and-reference',
    pressure: 'none',
  }
}
```

- [x] **Step 4: Implement `RecoveryRunPlanner.ts`**

Create `packages/agent-runtime/src/agent/control-plane/RecoveryRunPlanner.ts`:

```ts
import {
  contextDegradeStaircaseLength,
  resolveContextDegradeAction,
} from '../ContextDegradeLadder'
import type { RecoveryRunPlan } from './AgentRunPlan'

export interface PlanRecoveryRunInput {
  forcedToolChoice?: { type: 'tool'; toolName: string }
}

export function planRecoveryRun(input: PlanRecoveryRunInput): RecoveryRunPlan {
  const forced = Boolean(input.forcedToolChoice)
  return {
    ignoredToolChoice: {
      enabled: forced,
      maxRetries: forced ? 1 : 0,
      fallbackReminderId: forced ? 'tool-space-bootstrap-ignored-tool-choice' : undefined,
    },
    contextOverflow: {
      ladder: Array.from({ length: contextDegradeStaircaseLength('solo') }, (_value, index) =>
        resolveContextDegradeAction('solo', index)
      ),
    },
    missingCapability: {
      action: 'discover',
    },
    staleEvidence: {
      action: 'none',
    },
  }
}
```

- [x] **Step 5: Export the planners**

Modify `packages/agent-runtime/src/agent/control-plane/index.ts`:

```ts
export type { PlanContextRunInput } from './ContextRunPlanner'
export { planContextRun } from './ContextRunPlanner'
export type { PlanRecoveryRunInput } from './RecoveryRunPlanner'
export { planRecoveryRun } from './RecoveryRunPlanner'
```

- [x] **Step 6: Run tests**

Run:

```bash
bun test src/test/main/agent/control-plane/ContextRecoveryPlanner.test.ts
```

Expected: PASS.

- [x] **Step 7: Run typecheck**

Run:

```bash
PATH="$PWD/node_modules/.bin:$PATH" bun run scripts:run typecheck:node
```

Expected: PASS.

- [x] **Step 8: Commit**

```bash
git add packages/agent-runtime/src/agent/control-plane/ContextRunPlanner.ts \
  packages/agent-runtime/src/agent/control-plane/RecoveryRunPlanner.ts \
  packages/agent-runtime/src/agent/control-plane/index.ts \
  src/test/main/agent/control-plane/ContextRecoveryPlanner.test.ts
git commit -m "refactor: add context and recovery planners"
```

---

### Task 4: Add Capability Run Planner Around Existing Behavior

**Files:**
- Create: `packages/agent-runtime/src/agent/control-plane/CapabilityRunPlanner.ts`
- Modify: `packages/agent-runtime/src/agent/control-plane/index.ts`
- Test: `src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts`

- [x] **Step 1: Write the failing capability tests**

Create `src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts`:

```ts
/**
 * @test-meta
 * title: Agent runtime capability planner
 * summary: 主进程 · 智能体：验证控制面保留当前工具预加载、保护工具和预算行为。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { planCapabilityRun } from '@velaros-ai/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros-ai/core/constants/workspaceToolNames'
import type { ToolCategoryId, ToolDescriptor } from '@velaros-ai/core/types'

const ToolSpaceTools = ['tool_reflect', 'tool_map', 'tool_find', 'tool_page', 'tool_read', 'tool_replace']

function descriptor(name: string, categoryId: ToolCategoryId): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId,
    systemEnabled: true,
  }
}

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

test('planCapabilityRun preloads workspace inspection and forces tool_find', () => {
  const categories = [
    { category: { id: 'general' as ToolCategoryId }, tools: ToolSpaceTools.map((name) => descriptor(name, 'general')) },
    {
      category: { id: 'workspace-inspect' as ToolCategoryId },
      tools: [
        descriptor(WorkspaceKernelToolNames.status, 'workspace-inspect'),
        descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect'),
        descriptor(WorkspaceKernelToolNames.search, 'workspace-inspect'),
      ],
    },
  ]

  const plan = planCapabilityRun({
    messages: [user('去读代码，根据当前系统实现判断')],
    runProfile: 'balanced',
    configuredTools: [
      ...ToolSpaceTools,
      WorkspaceKernelToolNames.status,
      WorkspaceKernelToolNames.read,
      WorkspaceKernelToolNames.search,
    ],
    roleAllowedTools: [
      ...ToolSpaceTools,
      WorkspaceKernelToolNames.status,
      WorkspaceKernelToolNames.read,
      WorkspaceKernelToolNames.search,
    ],
    currentVisibleToolNames: ToolSpaceTools,
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [categories[0]],
    runtimeToolCategories: categories,
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    turn: 1,
    toolSchemaChars: Object.fromEntries([
      ...ToolSpaceTools,
      WorkspaceKernelToolNames.status,
      WorkspaceKernelToolNames.read,
      WorkspaceKernelToolNames.search,
    ].map((name) => [name, 100])),
    toolSchemaCharBudget: 100_000,
    toolUsageScores: {},
  })

  assert.deepEqual(plan.requestedCategories, ['workspace-inspect'])
  assert.equal(plan.forcedToolChoice?.toolName, 'tool_find')
  assert.ok(plan.residentToolNames.includes(WorkspaceKernelToolNames.read))
})

test('planCapabilityRun does not pass illegal forced toolChoice when discovery tool is dropped', () => {
  const plan = planCapabilityRun({
    messages: [user('去读代码')],
    runProfile: 'balanced',
    configuredTools: [],
    roleAllowedTools: [],
    currentVisibleToolNames: [],
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [],
    runtimeToolCategories: [],
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    turn: 1,
    toolSchemaChars: {},
    toolSchemaCharBudget: 100_000,
    toolUsageScores: {},
  })

  assert.equal(plan.forcedToolChoice, undefined)
})
```

- [x] **Step 2: Run the tests and verify they fail**

Run:

```bash
bun test src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts
```

Expected: FAIL because `planCapabilityRun` does not exist.

- [x] **Step 3: Implement `CapabilityRunPlanner.ts`**

Create `packages/agent-runtime/src/agent/control-plane/CapabilityRunPlanner.ts`:

```ts
import { expandWorkspaceBundleInCategoryList } from '@velaros-ai/core/constants/toolCategories'
import { WorkspaceKernelToolNames } from '@velaros-ai/core/constants/workspaceToolNames'
import type { RunProfileId, ToolCategoryId, ToolDescriptor } from '@velaros-ai/core/types'

import { resolveSoloLoopTools } from '../LoopRuntime'
import { applyRunProfileToolExposure } from '../RunProfile'
import {
  planToolSpaceBootstrap,
  type ToolSpaceBootstrapState,
} from '../ToolSpaceBootstrapPlanner'
import type { CapabilityRunPlan } from './AgentRunPlan'

const WorkspaceExecuteCommandToolName = 'velaros_workspace_run_command'
const WorkspaceCoreProtectedToolNames = new Set<string>([
  WorkspaceKernelToolNames.status,
  WorkspaceKernelToolNames.read,
  WorkspaceKernelToolNames.stat,
  WorkspaceKernelToolNames.search,
  WorkspaceKernelToolNames.listFiles,
  WorkspaceKernelToolNames.diff,
  WorkspaceKernelToolNames.prepareEdit,
  WorkspaceKernelToolNames.commitEdit,
  WorkspaceKernelToolNames.applyEdit,
  WorkspaceKernelToolNames.validate,
  WorkspaceExecuteCommandToolName,
])

interface ToolCategory<TTool extends { name: string } = ToolDescriptor> {
  category: { id: ToolCategoryId }
  tools: TTool[]
}

export interface PlanCapabilityRunInput {
  messages: Parameters<typeof planToolSpaceBootstrap>[0]['messages']
  runProfile: RunProfileId
  configuredTools?: string[]
  roleAllowedTools: string[]
  currentVisibleToolNames: readonly string[]
  enabledToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolNames: readonly string[]
  visibleEnabledToolCategories: Array<ToolCategory<ToolDescriptor>>
  runtimeToolCategories: Array<ToolCategory<ToolDescriptor>>
  allowedToolCategoryIds: readonly ToolCategoryId[]
  hasWorkspaceRoot: boolean
  turn: number
  toolSchemaChars?: Readonly<Record<string, number>>
  toolSchemaCharBudget: number
  toolUsageScores?: Readonly<Record<string, number>>
  bootstrapState?: ToolSpaceBootstrapState
}

function mergeToolCategory<TTool extends { name: string }>(
  target: Map<ToolCategoryId, ToolCategory<TTool>>,
  entry: ToolCategory<TTool>
): void {
  const existing = target.get(entry.category.id)
  if (!existing) {
    target.set(entry.category.id, { category: entry.category, tools: [...entry.tools] })
    return
  }

  const existingToolNames = new Set(existing.tools.map((tool) => tool.name))
  for (const tool of entry.tools) {
    if (!existingToolNames.has(tool.name)) {
      existing.tools.push(tool)
      existingToolNames.add(tool.name)
    }
  }
}

function resolveToolCategoriesForExposure(input: {
  visibleEnabledToolCategories: Array<ToolCategory<ToolDescriptor>>
  runtimeToolCategories: Array<ToolCategory<ToolDescriptor>>
  enabledToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
}): Array<ToolCategory<ToolDescriptor>> {
  const merged = new Map<ToolCategoryId, ToolCategory<ToolDescriptor>>()
  const recoverableCategoryIds = new Set(
    expandWorkspaceBundleInCategoryList([
      ...input.enabledToolCategoryIds,
      ...input.budgetOverrideToolCategoryIds,
    ])
  )

  for (const entry of input.visibleEnabledToolCategories) {
    mergeToolCategory(merged, entry)
  }
  for (const entry of input.runtimeToolCategories) {
    if (recoverableCategoryIds.has(entry.category.id)) {
      mergeToolCategory(merged, entry)
    }
  }

  return [...merged.values()]
}

function resolveProtectedTools(input: {
  enabledToolCategories: Array<ToolCategory<ToolDescriptor>>
  budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolNames: readonly string[]
}): string[] {
  const protectedTools = new Set<string>()
  const budgetOverrideCategorySet = new Set(input.budgetOverrideToolCategoryIds)
  const enabledToolNames = new Set(
    input.enabledToolCategories.flatMap((entry) => entry.tools.map((tool) => tool.name))
  )
  const workspaceEnabled = input.enabledToolCategories.some((entry) =>
    entry.category.id.startsWith('workspace-')
  )

  for (const entry of input.enabledToolCategories) {
    if (!budgetOverrideCategorySet.has(entry.category.id)) {
      continue
    }
    for (const tool of entry.tools) {
      protectedTools.add(tool.name)
    }
  }

  if (workspaceEnabled) {
    for (const toolName of WorkspaceCoreProtectedToolNames) {
      if (enabledToolNames.has(toolName)) {
        protectedTools.add(toolName)
      }
    }
  }

  for (const toolName of input.budgetOverrideToolNames) {
    protectedTools.add(toolName)
  }

  return [...protectedTools]
}

export function planCapabilityRun(input: PlanCapabilityRunInput): CapabilityRunPlan {
  const bootstrap = planToolSpaceBootstrap({
    messages: input.messages,
    currentVisibleToolNames: [
      ...new Set([...input.currentVisibleToolNames, 'tool_map', 'tool_find']),
    ],
    enabledToolCategories: input.enabledToolCategoryIds,
    allowedToolCategories: input.allowedToolCategoryIds,
    hasWorkspaceRoot: input.hasWorkspaceRoot,
    turn: input.turn,
    state: input.bootstrapState,
  })
  const nextEnabledCategoryIds = [...new Set([
    ...input.enabledToolCategoryIds,
    ...bootstrap.pageInCategories,
  ])]
  const nextBudgetOverrideCategoryIds = [...new Set([
    ...input.budgetOverrideToolCategoryIds,
    ...bootstrap.pageInCategories,
  ])]
  const enabledToolCategories = resolveToolCategoriesForExposure({
    visibleEnabledToolCategories: input.visibleEnabledToolCategories,
    runtimeToolCategories: input.runtimeToolCategories,
    enabledToolCategoryIds: nextEnabledCategoryIds,
    budgetOverrideToolCategoryIds: nextBudgetOverrideCategoryIds,
  })
  const protectedToolNames = resolveProtectedTools({
    enabledToolCategories,
    budgetOverrideToolCategoryIds: nextBudgetOverrideCategoryIds,
    budgetOverrideToolNames: input.budgetOverrideToolNames,
  })
  const enabledToolDescriptors = enabledToolCategories.flatMap((entry) => entry.tools)
  const baseAllowedToolNames = resolveSoloLoopTools({
    configuredTools: input.configuredTools,
    roleAllowedTools: input.roleAllowedTools,
    enabledToolNames: enabledToolDescriptors.map((tool) => tool.name),
  })
  const exposure = applyRunProfileToolExposure(baseAllowedToolNames, input.runProfile, {
    protectedTools: protectedToolNames,
    toolDescriptors: enabledToolDescriptors,
    toolSchemaChars: input.toolSchemaChars,
    maxToolSchemaCharsOverride: input.toolSchemaCharBudget,
    toolUsageScores: input.toolUsageScores,
  })
  const forcedToolChoice =
    bootstrap.forcedToolChoice && exposure.allowedTools.includes(bootstrap.forcedToolChoice.toolName)
      ? bootstrap.forcedToolChoice
      : undefined

  return {
    requestedCategories: bootstrap.pageInCategories,
    enabledCategories: nextEnabledCategoryIds,
    protectedToolNames,
    baseAllowedToolNames,
    residentToolNames: exposure.allowedTools,
    droppedToolNames: exposure.droppedTools,
    forcedToolChoice,
    pageFaults: [],
    bootstrapState: bootstrap.nextState,
    bootstrapReminder: forcedToolChoice ? bootstrap.internalReminder ?? undefined : undefined,
  }
}

export { resolveProtectedTools, resolveToolCategoriesForExposure }
```

- [x] **Step 4: Export capability planner**

Modify `packages/agent-runtime/src/agent/control-plane/index.ts`:

```ts
export type { PlanCapabilityRunInput } from './CapabilityRunPlanner'
export {
  planCapabilityRun,
  resolveProtectedTools as resolveControlPlaneProtectedTools,
  resolveToolCategoriesForExposure as resolveControlPlaneToolCategoriesForExposure,
} from './CapabilityRunPlanner'
```

- [x] **Step 5: Run capability tests**

Run:

```bash
bun test src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts
```

Expected: PASS.

- [x] **Step 6: Run existing bootstrap and run-profile tests**

Run:

```bash
bun test src/test/main/agent/ToolSpaceBootstrapPlanner.test.ts src/test/main/agent/RunProfile.test.ts
```

Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add packages/agent-runtime/src/agent/control-plane/CapabilityRunPlanner.ts \
  packages/agent-runtime/src/agent/control-plane/index.ts \
  src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts
git commit -m "refactor: add capability run planner"
```

---

### Task 5: Compose AgentRunPlanner

**Files:**
- Create: `packages/agent-runtime/src/agent/control-plane/AgentRunPlanner.ts`
- Modify: `packages/agent-runtime/src/agent/control-plane/index.ts`
- Test: `src/test/main/agent/control-plane/AgentRunPlanner.test.ts`

- [x] **Step 1: Write the failing composed planner test**

Create `src/test/main/agent/control-plane/AgentRunPlanner.test.ts`:

```ts
/**
 * @test-meta
 * title: Agent runtime run planner
 * summary: 主进程 · 智能体：验证控制面将 intent、context、capability、prompt、recovery 组合为单一计划。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { buildAgentRunPlan } from '@velaros-ai/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros-ai/core/constants/workspaceToolNames'
import type { ToolCategoryId, ToolDescriptor } from '@velaros-ai/core/types'

function descriptor(name: string, categoryId: ToolCategoryId): ToolDescriptor {
  return { name, description: `${name} description`, permissions: [], categoryId, systemEnabled: true }
}

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

test('buildAgentRunPlan composes a workspace discovery run plan', () => {
  const toolSpaceTools = ['tool_reflect', 'tool_map', 'tool_find', 'tool_page', 'tool_read', 'tool_replace']
  const plan = buildAgentRunPlan({
    turn: 1,
    history: [user('去读代码，根据当前系统实现判断')],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 200_000,
      runProfile: 'balanced',
      runProfileReason: 'test',
    },
    requestedRunProfile: 'balanced',
    configuredTools: [...toolSpaceTools, WorkspaceKernelToolNames.read],
    roleAllowedTools: [...toolSpaceTools, WorkspaceKernelToolNames.read],
    currentVisibleToolNames: toolSpaceTools,
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [
      { category: { id: 'general' as ToolCategoryId }, tools: toolSpaceTools.map((name) => descriptor(name, 'general')) },
    ],
    runtimeToolCategories: [
      { category: { id: 'general' as ToolCategoryId }, tools: toolSpaceTools.map((name) => descriptor(name, 'general')) },
      { category: { id: 'workspace-inspect' as ToolCategoryId }, tools: [descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect')] },
    ],
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    toolSchemaChars: Object.fromEntries([...toolSpaceTools, WorkspaceKernelToolNames.read].map((name) => [name, 100])),
    toolUsageScores: {},
  })

  assert.equal(plan.turn, 1)
  assert.equal(plan.intent.requiresWorkspaceRead, true)
  assert.equal(plan.capabilities.forcedToolChoice?.toolName, 'tool_find')
  assert.ok(plan.capabilities.residentToolNames.includes(WorkspaceKernelToolNames.read))
  assert.equal(plan.recovery.ignoredToolChoice.enabled, true)
  assert.ok(plan.prompt.internalReminders.some((reminder) => reminder.phase === 'before-model'))
  assert.ok(plan.ledger.some((entry) => entry.source === 'intent'))
})
```

- [x] **Step 2: Run the test and verify it fails**

Run:

```bash
bun test src/test/main/agent/control-plane/AgentRunPlanner.test.ts
```

Expected: FAIL because `buildAgentRunPlan` does not exist.

- [x] **Step 3: Implement `AgentRunPlanner.ts`**

Create `packages/agent-runtime/src/agent/control-plane/AgentRunPlanner.ts`:

```ts
import type { ModelMessage } from 'ai'

import type { RunProfileId, ToolCategoryId, ToolDescriptor } from '@velaros-ai/core/types'

import { RunProfileDefinitions } from '../RunProfile'
import type { AgentRunPlan, AgentRuntimePlan } from './AgentRunPlan'
import { createAgentRunPlanLedgerEntry } from './AgentRunPlanLedger'
import { planCapabilityRun, type PlanCapabilityRunInput } from './CapabilityRunPlanner'
import { planContextRun } from './ContextRunPlanner'
import { buildIntentLedger, planAgentIntent } from './IntentPlanner'
import { planRecoveryRun } from './RecoveryRunPlanner'

export interface BuildAgentRunPlanInput
  extends Omit<PlanCapabilityRunInput, 'messages' | 'runProfile' | 'toolSchemaCharBudget'> {
  turn: number
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileId
  currentVisibleToolNames: readonly string[]
  enabledToolCategoryIds: readonly ToolCategoryId[]
  toolSchemaChars?: Readonly<Record<string, number>>
  toolUsageScores?: Readonly<Record<string, number>>
  runtimeToolCategories: Array<{ category: { id: ToolCategoryId }; tools: ToolDescriptor[] }>
}

export function buildAgentRunPlan(input: BuildAgentRunPlanInput): AgentRunPlan {
  const intent = planAgentIntent({ messages: input.history })
  const context = planContextRun({
    model: input.roleRuntime.model,
    contextWindow: input.roleRuntime.contextWindow,
    toolSchemaChars: input.toolSchemaChars,
  })
  const capabilities = planCapabilityRun({
    ...input,
    messages: input.history,
    runProfile: input.roleRuntime.runProfile,
    toolSchemaCharBudget: context.toolSchemaCharBudget,
  })
  const runProfileDefinition = RunProfileDefinitions[input.roleRuntime.runProfile]
  const maxSystemPromptChars = runProfileDefinition.budget.maxSystemPromptChars
  const promptBudget = Number.isFinite(maxSystemPromptChars)
    ? {
        profile: input.roleRuntime.runProfile,
        maxChars: maxSystemPromptChars as number,
      }
    : undefined
  const recovery = planRecoveryRun({ forcedToolChoice: capabilities.forcedToolChoice })
  const promptReminders = capabilities.bootstrapReminder
    ? [
        {
          id: 'tool-space-bootstrap-before-model',
          phase: 'before-model' as const,
          reason: 'capability planner requires tool-space discovery',
          text: capabilities.bootstrapReminder,
          dedupeKey: 'tool-space-bootstrap',
        },
      ]
    : []
  const verification = {
    evidenceRequired: intent.requiresEvidence,
    minimumActions: [
      ...(intent.requiresWorkspaceRead ? (['read-workspace'] as const) : []),
      ...(intent.requiresMutation ? (['inspect-diff'] as const) : []),
      ...(intent.requiresVerification ? (['run-targeted-tests'] as const) : []),
    ],
    finishingGate: intent.requiresVerification ? ('auto-verify' as const) : ('none' as const),
  }
  const ledger = [
    ...buildIntentLedger(intent),
    createAgentRunPlanLedgerEntry({
      source: 'context',
      action: 'allocate-zones',
      reason: 'ContextOS zone allocation created for this turn',
      details: {
        contextWindow: context.contextWindow,
        usableContextWindow: context.usableContextWindow,
        toolSchemaCharBudget: context.toolSchemaCharBudget,
      },
    }),
    createAgentRunPlanLedgerEntry({
      source: 'capability',
      action: capabilities.forcedToolChoice ? 'force-discovery' : 'resolve-resident-tools',
      reason: capabilities.forcedToolChoice
        ? 'capability planner selected a discovery tool'
        : 'capability planner resolved resident tools without forced discovery',
      details: {
        forcedToolChoice: capabilities.forcedToolChoice,
        requestedCategories: capabilities.requestedCategories,
        residentToolCount: capabilities.residentToolNames.length,
        droppedToolCount: capabilities.droppedToolNames.length,
      },
    }),
  ]

  return {
    id: `agent-run-plan:${input.turn}`,
    turn: input.turn,
    intent,
    runtime: input.roleRuntime,
    capabilities,
    context,
    prompt: {
      runProfile: input.roleRuntime.runProfile,
      promptBudget,
      internalReminders: promptReminders,
    },
    recovery,
    verification,
    ledger,
  }
}
```

- [x] **Step 4: Export composed planner**

Modify `packages/agent-runtime/src/agent/control-plane/index.ts`:

```ts
export type { BuildAgentRunPlanInput } from './AgentRunPlanner'
export { buildAgentRunPlan } from './AgentRunPlanner'
```

- [x] **Step 5: Run composed planner test**

Run:

```bash
bun test src/test/main/agent/control-plane/AgentRunPlanner.test.ts
```

Expected: PASS.

- [x] **Step 6: Run all control-plane tests**

Run:

```bash
bun test src/test/main/agent/control-plane
```

Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add packages/agent-runtime/src/agent/control-plane/AgentRunPlanner.ts \
  packages/agent-runtime/src/agent/control-plane/index.ts \
  src/test/main/agent/control-plane/AgentRunPlanner.test.ts
git commit -m "refactor: compose agent run planner"
```

---

### Task 6: Connect SoloLoop To AgentRunPlan

**Files:**
- Modify: `packages/agent-runtime/src/agent/SoloLoop.ts`
- Modify: `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`
- Test: existing SoloLoop bootstrap test

- [x] **Step 1: Extend the existing SoloLoop test to assert plan-shaped telemetry**

Modify `createRunContextHelper().buildTurnContextPayload` in `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts` only if `SoloLoop` includes plan ledger in turn context. For the first backend-only pass, keep the existing test and add one assertion that still matters:

```ts
assert.ok(streamTurnCalls[0]?.allowTools.includes(WorkspaceKernelToolNames.read))
assert.equal(streamTurnCalls[0]?.toolChoice?.toolName, 'tool_find')
```

These assertions already exist. Do not add renderer telemetry expectations in this task.

- [x] **Step 2: Import the composed planner in `SoloLoop.ts`**

Modify `packages/agent-runtime/src/agent/SoloLoop.ts` imports:

```ts
import { buildAgentRunPlan, type ToolSpaceBootstrapState } from './control-plane'
```

Keep `markToolSpaceBootstrapDiscoverySatisfied` imported from `ToolSpaceBootstrapPlanner` for this phase, because successful tool-use state mutation still happens after stream execution.

- [x] **Step 3: Replace inline planning block with `buildAgentRunPlan`**

In `SoloLoop.execute`, after `runProfile` is resolved and automatic categories are enabled, replace the inline `bootstrapPlan`, `zoneAllocation`, `toolExposure`, `bootstrapToolChoice`, and `promptBudget` calculation with:

```ts
const runtimeToolCategories = args.toolContext.listToolCategories('all')
const allowedToolCategoryIds = runtimeToolCategories
  .map((entry) => entry.category.id)
  .filter((categoryId) => args.toolContext.codingSession.isToolCategoryAllowed(categoryId))
const toolSchemaChars = this.toolRegistry.estimateToolSerializedCharsByName?.(
  args.toolContext,
  resolveSoloLoopTools({
    configuredTools: args.config.tools,
    roleAllowedTools: args.resolution.allowedTools,
    enabledToolNames: runtimeToolCategories.flatMap((entry) =>
      entry.tools.map((tool) => tool.name)
    ),
  })
)
const runPlan = buildAgentRunPlan({
  turn,
  history: args.history,
  roleRuntime: {
    providerId: roleRuntime.providerId,
    model: roleRuntime.model,
    contextWindow: roleRuntime.contextWindow,
    runProfile,
    runProfileReason: resolvedRunProfile.reason,
    modelRequestOptions: roleRuntime.modelRequestOptions,
  },
  requestedRunProfile: args.toolContext.codingSession.getRunProfile(),
  configuredTools: args.config.tools,
  roleAllowedTools: args.resolution.allowedTools,
  currentVisibleToolNames: args.toolContext.getCurrentVisibleToolNames(),
  enabledToolCategoryIds: args.toolContext.codingSession.getEnabledToolCategories(),
  budgetOverrideToolCategoryIds: args.toolContext.codingSession.getBudgetOverrideToolCategories(),
  budgetOverrideToolNames: args.toolContext.codingSession.getBudgetOverrideToolNames(),
  visibleEnabledToolCategories: args.toolContext.listToolCategories('enabled'),
  runtimeToolCategories,
  allowedToolCategoryIds,
  hasWorkspaceRoot: args.toolContext.hasWorkspaceRoot(),
  toolSchemaChars,
  toolUsageScores: args.toolContext.codingSession.getToolUsageScores?.(),
  bootstrapState: this.getToolSpaceBootstrapState(args.toolContext),
})
```

Then apply plan side effects:

```ts
if (!runPlan.capabilities.requestedCategories.isEmpty) {
  args.toolContext.codingSession.enableToolCategories(
    runPlan.capabilities.requestedCategories,
    'agent run plan: capability request'
  )
}
args.toolContext.setCurrentVisibleToolNames(runPlan.capabilities.residentToolNames)
this.setToolSpaceBootstrapState(args.toolContext, runPlan.capabilities.bootstrapState)
for (const reminder of runPlan.prompt.internalReminders.filter(
  (entry) => entry.phase === 'before-model'
)) {
  args.history.push(createInternalFollowUpMessage(reminder.text))
}
```

Use local aliases so the rest of the function changes minimally:

```ts
const zoneAllocation = runPlan.context.zoneAllocation
let allowedTools = runPlan.capabilities.residentToolNames
const bootstrapToolChoice = runPlan.capabilities.forcedToolChoice ?? null
const promptBudget = runPlan.prompt.promptBudget ?? null
const enabledToolCategories = runPlan.capabilities.enabledCategories
const protectedTools = runPlan.capabilities.protectedToolNames
const enabledToolDescriptors = runtimeToolCategories
  .filter((entry) => runPlan.capabilities.enabledCategories.includes(entry.category.id))
  .flatMap((entry) => entry.tools)
const baseAllowedTools = runPlan.capabilities.baseAllowedToolNames
const toolExposure = {
  allowedTools,
  droppedTools: runPlan.capabilities.droppedToolNames,
  maxToolCount: RunProfileDefinitions[runProfile].budget.maxToolCount,
}
```

- [x] **Step 4: Update ignored forced-discovery fallback to use `runPlan.recovery`**

Replace:

```ts
bootstrapPlan.internalReminder &&
(this.getToolSpaceBootstrapState(args.toolContext).forcedDiscoveryCount ?? 0) < 2
```

with:

```ts
runPlan.recovery.ignoredToolChoice.enabled &&
(this.getToolSpaceBootstrapState(args.toolContext).forcedDiscoveryCount ?? 0) <=
  runPlan.recovery.ignoredToolChoice.maxRetries
```

Use the first before-model reminder as fallback text:

```ts
const bootstrapReminder = runPlan.prompt.internalReminders.find(
  (entry) => entry.id === 'tool-space-bootstrap-before-model'
)?.text
```

- [x] **Step 5: Run SoloLoop bootstrap test**

Run:

```bash
bun test src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
```

Expected: PASS. The model still receives `tool_find` first, workspace-inspect is still preloaded, and ignored tool choice retries once.

- [x] **Step 6: Run wider regression tests**

Run:

```bash
bun test src/test/main/agent/control-plane src/test/main/agent/ToolSpaceBootstrapPlanner.test.ts src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts src/test/main/agent/RunProfile.test.ts src/test/tools/collections/BuiltinTools.test.ts
```

Expected: PASS.

- [x] **Step 7: Run node typecheck**

Run:

```bash
PATH="$PWD/node_modules/.bin:$PATH" bun run scripts:run typecheck:node
```

Expected: PASS.

- [x] **Step 8: Commit**

```bash
git add packages/agent-runtime/src/agent/SoloLoop.ts \
  src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
git commit -m "refactor: route solo loop through agent run plan"
```

---

### Task 7: Emit Backend-Only Control-Plane Ledger

**Files:**
- Modify: `packages/agent-runtime/src/agent/SoloLoop.ts`
- Modify: `packages/core/src/types/index.ts` only if turn context payload needs a typed optional field
- Test: `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`

- [x] **Step 1: Add a backend-only assertion to the SoloLoop test**

Modify `createEvents` in `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts` to capture turn contexts:

```ts
function createEvents(turnContexts: any[] = []) {
  return {
    emitRuntime: () => undefined,
    emitTurnContext: (payload: any) => {
      turnContexts.push(payload)
    },
    emitAssistantRaw: () => undefined,
    emitToolResult: () => undefined,
    emitToolError: () => undefined,
    emitToolCallStart: () => undefined,
    emitToolCallEnd: () => undefined,
  } as any
}
```

Update `createExecuteArgs` to accept `events = createEvents()` and pass it through.

Add to the first test:

```ts
const turnContexts: any[] = []
const events = createEvents(turnContexts)
const result = await loop.execute(
  createExecuteArgs([{ role: 'user', content: '去读代码，根据当前系统实现判断' }], toolContext, events)
)

assert.ok(
  turnContexts.some((payload) =>
    payload.controlPlaneLedger?.some((entry: any) => entry.action === 'force-discovery')
  )
)
```

- [x] **Step 2: Run test and verify it fails**

Run:

```bash
bun test src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
```

Expected: FAIL because `controlPlaneLedger` is not included.

- [x] **Step 3: Add ledger to turn context payload**

When calling `buildTurnContextPayload` in `SoloLoop.ts`, pass an extra optional field if the helper accepts passthrough args. If it does not, append after building:

```ts
const turnContextPayload = this.runContextHelper.buildTurnContextPayload({
  // existing args
})
args.events.emitTurnContext({
  ...turnContextPayload,
  controlPlaneLedger: runPlan.ledger,
})
```

Do not add renderer UI rendering in this task.

- [x] **Step 4: Run test**

Run:

```bash
bun test src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
```

Expected: PASS.

- [x] **Step 5: Run targeted verification**

Run:

```bash
bun test src/test/main/agent/control-plane src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
PATH="$PWD/node_modules/.bin:$PATH" bun run scripts:run typecheck:node
```

Expected: PASS.

- [x] **Step 6: Commit**

```bash
git add packages/agent-runtime/src/agent/SoloLoop.ts \
  src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
git commit -m "refactor: emit agent run plan ledger"
```

---

### Task 8: Final Regression And Documentation

**Files:**
- Modify: `docs/superpowers/specs/2026-06-03-agent-runtime-control-plane-design.md` only if implementation decisions differ from the spec
- Modify: `docs/architecture-map.md` only if it already tracks agent runtime package responsibilities

- [x] **Step 1: Run full targeted regression**

Run:

```bash
bun test src/test/main/agent/control-plane \
  src/test/main/agent/ToolSpaceBootstrapPlanner.test.ts \
  src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts \
  src/test/main/agent/RunProfile.test.ts \
  src/test/tools/collections/BuiltinTools.test.ts
```

Expected: PASS.

- [x] **Step 2: Run node typecheck**

Run:

```bash
PATH="$PWD/node_modules/.bin:$PATH" bun run scripts:run typecheck:node
```

Expected: PASS.

- [x] **Step 3: Inspect git status**

Run:

```bash
git status --short
```

Expected: Only files touched by these tasks plus pre-existing unrelated workspace changes. Do not stage unrelated files.

- [x] **Step 4: Commit docs if changed**

If implementation required doc updates:

```bash
git add docs/superpowers/specs/2026-06-03-agent-runtime-control-plane-design.md docs/architecture-map.md
git commit -m "docs: update agent runtime control plane notes"
```

If docs did not change, skip this step.

- [x] **Step 5: Final summary**

Report:

- commits created,
- tests run,
- behavior intentionally unchanged,
- remaining follow-ups: fold `ToolSpaceBootstrapPlanner` into `IntentPlanner`, add empty high-input output recovery, and expose ledger in renderer debug UI.

## Completion Evidence

Completed on `main`.

- Control-plane implementation exists under `packages/agent-runtime/src/agent/control-plane/**`.
- `SoloStreamLoop` uses `prepareSoloRunPlanForTurn` and emits backend-only `controlPlaneLedger`.
- Targeted regression passed:
  `bun test src/test/main/agent/control-plane src/test/main/agent/ToolSpaceBootstrapPlanner.test.ts src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts src/test/main/agent/RunProfile.test.ts src/test/tools/collections/BuiltinTools.test.ts`.
- Typecheck passed: `bun run scripts:run typecheck:node`.
