# Context Compiler Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a global Context Memory OS and provider request compiler so every model request is zone-managed, measured against the final provider payload, deduplicated by content, model-assisted summarized when needed, and retried safely under context pressure.

**Architecture:** Add a narrow set of runtime context modules under `packages/agent-runtime/src/agent/context/`. Phase 1 is behavior-preserving: classify provider-bound content into global zones and emit a ledger without changing messages. Later phases add payload references, semantic compression, send gating, recovery, and UI telemetry.

**Tech Stack:** TypeScript, Bun tests, AI SDK `ModelMessage`, existing `contextZones`, `estimateContextUsage`, `sanitizeHistoryForProvider`, `ChatPayloadStore`, `ContextRetrievalService`, and `ContextDegradeLadder`.

---

## File Structure

- Create `packages/agent-runtime/src/agent/context/ContextMemoryZones.ts`
  Defines global zone IDs, default policies, old-zone compatibility mapping, and zone assignment helpers.
- Create `packages/agent-runtime/src/agent/context/ContextLedger.ts`
  Defines ledger entries and helpers for estimating block size.
- Create `packages/agent-runtime/src/agent/context/ContextMemoryOS.ts`
  Classifies system, messages, tool schemas, retrieval handles, and payload manifests into zones.
- Create `packages/agent-runtime/src/agent/context/ProviderRequestCompiler.ts`
  Builds final provider request views and emits zone-aware accounting.
- Create `packages/agent-runtime/src/agent/context/ContextPayloadStore.ts`
  Defines payload storage abstraction and in-memory test implementation.
- Create `packages/agent-runtime/src/agent/context/ToolResultCanonicalizer.ts`
  Hashes and references repeated/large tool payloads.
- Create `packages/agent-runtime/src/agent/context/SemanticContextCompressor.ts`
  Runs model-assisted summary with deterministic fallback.
- Modify `packages/agent-runtime/src/agent/context/index.ts`
  Barrel export for the new context runtime modules.
- Modify `packages/agent-runtime/src/agent/StreamTurn.ts`
  Consume compiled request instead of rebuilding messages directly.
- Modify `packages/agent-runtime/src/agent/QueryTurn.ts`
  Consume compiled request for query turns.
- Modify `packages/agent-runtime/src/agent/SoloLoop.ts`
  Compile before send, handle compiler send gate and context-pressure recovery.
- Modify `packages/agent-runtime/src/agent/QueryLoop.ts`
  Compile before send, handle compiler send gate for sub-agent query runs.
- Modify `src/main/chat/contextRetrieval/PayloadReader.ts`
  Allow payload retrieval by `payloadRef`.
- Modify `src/main/tools/collections/builtin/ContextRetrieval.ts`
  Extend read schema to accept `payloadRef`.
- Modify `src/renderer/src/components/debug/builders/ChatDebugModelContextBuilders.tsx`
  Show per-zone pressure and top ledger entries.

## Task 1: Global Zone Ledger Skeleton

**Files:**
- Create: `packages/agent-runtime/src/agent/context/ContextMemoryZones.ts`
- Create: `packages/agent-runtime/src/agent/context/ContextLedger.ts`
- Create: `packages/agent-runtime/src/agent/context/ContextMemoryOS.ts`
- Create: `packages/agent-runtime/src/agent/context/index.ts`
- Test: `src/test/main/agent/context/ContextMemoryOS.test.ts`

- [ ] **Step 1: Write the failing zone assignment test**

```ts
import assert from 'node:assert/strict'
import { test } from 'bun:test'

import {
  ContextMemoryOS,
  ContextMemoryZoneIds,
} from '@velaros-ai/agent-runtime/agent/context'

test('ContextMemoryOS assigns every provider-bound block to one global zone', () => {
  const os = new ContextMemoryOS()
  const result = os.classify({
    systemPrompt: 'system rules',
    messages: [
      { role: 'user', content: 'current task' },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'tool_find',
            output: { type: 'text', value: '{"op":"find","pages":[]}' },
          },
        ],
      },
    ],
    toolSchemaChars: { tool_find: 1200 },
    retrievalHandles: [
      { id: 'tool:call_1', summary: 'tool_find result', estimatedChars: 400 },
    ],
  })

  assert.ok(result.blocks.length >= 4)
  assert.equal(result.blocks.every((block) => ContextMemoryZoneIds.includes(block.zone)), true)
  assert.equal(result.blocks.filter((block) => block.zone === 'kernel').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'tool-schemas').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'recent-turns').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'tool-payloads').length, 1)
  assert.equal(result.blocks.filter((block) => block.zone === 'retrieval-index').length, 1)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/main/agent/context/ContextMemoryOS.test.ts`

Expected: fails because `@velaros-ai/agent-runtime/agent/context` or `ContextMemoryOS` does not exist.

- [ ] **Step 3: Implement global zones and ledger**

Create `ContextMemoryZones.ts`:

```ts
export type ContextMemoryZoneId =
  | 'kernel'
  | 'tool-schemas'
  | 'active-task'
  | 'pinned-evidence'
  | 'recent-turns'
  | 'semantic-summary'
  | 'retrieval-index'
  | 'recall'
  | 'tool-payloads'
  | 'diagnostics'

export const ContextMemoryZoneIds: readonly ContextMemoryZoneId[] = [
  'kernel',
  'tool-schemas',
  'active-task',
  'pinned-evidence',
  'recent-turns',
  'semantic-summary',
  'retrieval-index',
  'recall',
  'tool-payloads',
  'diagnostics',
]

export type ContextMemoryReclaimAction =
  | 'keep'
  | 'summarize'
  | 'reference'
  | 'evict'
  | 'page-out'

export interface ContextMemoryZonePolicy {
  zone: ContextMemoryZoneId
  reservedRatio: number
  limitRatio: number
  priority: number
  reclaimOrder: ContextMemoryReclaimAction[]
}

export const DefaultContextMemoryZonePolicies: Record<ContextMemoryZoneId, ContextMemoryZonePolicy> = {
  kernel: { zone: 'kernel', reservedRatio: 0.06, limitRatio: 0.18, priority: 100, reclaimOrder: ['keep'] },
  'tool-schemas': { zone: 'tool-schemas', reservedRatio: 0.04, limitRatio: 0.24, priority: 70, reclaimOrder: ['page-out'] },
  'active-task': { zone: 'active-task', reservedRatio: 0.08, limitRatio: 0.18, priority: 95, reclaimOrder: ['keep'] },
  'pinned-evidence': { zone: 'pinned-evidence', reservedRatio: 0.04, limitRatio: 0.14, priority: 90, reclaimOrder: ['reference', 'summarize'] },
  'recent-turns': { zone: 'recent-turns', reservedRatio: 0.14, limitRatio: 0.32, priority: 85, reclaimOrder: ['reference', 'summarize'] },
  'semantic-summary': { zone: 'semantic-summary', reservedRatio: 0.03, limitRatio: 0.12, priority: 80, reclaimOrder: ['summarize'] },
  'retrieval-index': { zone: 'retrieval-index', reservedRatio: 0.02, limitRatio: 0.08, priority: 65, reclaimOrder: ['evict'] },
  recall: { zone: 'recall', reservedRatio: 0, limitRatio: 0.14, priority: 30, reclaimOrder: ['evict', 'summarize'] },
  'tool-payloads': { zone: 'tool-payloads', reservedRatio: 0.02, limitRatio: 0.18, priority: 60, reclaimOrder: ['reference'] },
  diagnostics: { zone: 'diagnostics', reservedRatio: 0, limitRatio: 0.04, priority: 10, reclaimOrder: ['evict'] },
}
```

Create `ContextLedger.ts`:

```ts
import type { ContextMemoryZoneId, ContextMemoryReclaimAction } from './ContextMemoryZones'

export interface ContextMemoryBlock {
  id: string
  zone: ContextMemoryZoneId
  priority: number
  chars: number
  estimatedTokens: number
  payloadRef?: string
  hash?: string
  stale?: boolean
  reclaim: ContextMemoryReclaimAction
  content: unknown
}

export interface ContextLedgerEntry {
  id: string
  zone: ContextMemoryZoneId
  chars: number
  estimatedTokens: number
  action: 'inline' | 'reference' | 'dedupe-reference' | 'summary' | 'drop'
  reason: string
  toolCallId?: string
  toolName?: string
  hash?: string
  ref?: string
}

export function estimateBlockChars(value: unknown): number {
  if (typeof value === 'string') return value.length
  try {
    return JSON.stringify(value)?.length ?? String(value).length
  } catch {
    return String(value).length
  }
}

export function estimateBlockTokens(chars: number): number {
  return Math.max(1, Math.ceil(chars / 4))
}
```

Create `ContextMemoryOS.ts`:

```ts
import type { ModelMessage } from 'ai'

import {
  DefaultContextMemoryZonePolicies,
  type ContextMemoryZoneId,
} from './ContextMemoryZones'
import {
  estimateBlockChars,
  estimateBlockTokens,
  type ContextMemoryBlock,
} from './ContextLedger'

interface RetrievalHandleInput {
  id: string
  summary: string
  estimatedChars?: number
}

interface ClassifyContextInput {
  systemPrompt: string
  messages: ModelMessage[]
  toolSchemaChars?: Record<string, number>
  retrievalHandles?: RetrievalHandleInput[]
}

interface ClassifiedContext {
  blocks: ContextMemoryBlock[]
}

function block(
  id: string,
  zone: ContextMemoryZoneId,
  content: unknown,
  reclaim: ContextMemoryBlock['reclaim']
): ContextMemoryBlock {
  const chars = estimateBlockChars(content)
  return {
    id,
    zone,
    priority: DefaultContextMemoryZonePolicies[zone].priority,
    chars,
    estimatedTokens: estimateBlockTokens(chars),
    reclaim,
    content,
  }
}

function isToolResultMessage(message: ModelMessage): boolean {
  return message.role === 'tool'
}

export class ContextMemoryOS {
  public classify(input: ClassifyContextInput): ClassifiedContext {
    const blocks: ContextMemoryBlock[] = [
      block('system', 'kernel', input.systemPrompt, 'keep'),
    ]

    input.messages.forEach((message, index) => {
      blocks.push(
        block(
          `message:${index}`,
          isToolResultMessage(message) ? 'tool-payloads' : 'recent-turns',
          message,
          isToolResultMessage(message) ? 'reference' : 'summarize'
        )
      )
    })

    Object.entries(input.toolSchemaChars ?? {}).forEach(([toolName, chars]) => {
      blocks.push({
        id: `tool-schema:${toolName}`,
        zone: 'tool-schemas',
        priority: DefaultContextMemoryZonePolicies['tool-schemas'].priority,
        chars,
        estimatedTokens: estimateBlockTokens(chars),
        reclaim: 'page-out',
        content: { toolName, chars },
      })
    })

    for (const handle of input.retrievalHandles ?? []) {
      const chars = handle.estimatedChars ?? estimateBlockChars(handle.summary)
      blocks.push({
        id: `retrieval:${handle.id}`,
        zone: 'retrieval-index',
        priority: DefaultContextMemoryZonePolicies['retrieval-index'].priority,
        chars,
        estimatedTokens: estimateBlockTokens(chars),
        reclaim: 'evict',
        content: handle,
      })
    }

    return { blocks }
  }
}
```

Create `index.ts`:

```ts
export * from './ContextMemoryZones'
export * from './ContextLedger'
export * from './ContextMemoryOS'
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/test/main/agent/context/ContextMemoryOS.test.ts`

Expected: 1 pass.

## Task 2: Provider Request Compiler Skeleton

**Files:**
- Create: `packages/agent-runtime/src/agent/context/ProviderRequestCompiler.ts`
- Modify: `packages/agent-runtime/src/agent/context/index.ts`
- Test: `src/test/main/agent/context/ProviderRequestCompiler.test.ts`

- [ ] **Step 1: Write the failing compiler accounting test**

```ts
import assert from 'node:assert/strict'
import { test } from 'bun:test'

import { ProviderRequestCompiler } from '@velaros-ai/agent-runtime/agent/context'

test('ProviderRequestCompiler measures final messages and tool schema blocks by zone', () => {
  const compiler = new ProviderRequestCompiler()
  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'hello' }],
    toolSchemaChars: { tool_find: 1000 },
    contextWindow: 100_000,
  })

  assert.equal(result.decision.okToSend, true)
  assert.equal(result.messages.length, 1)
  assert.ok(result.estimate.estimatedTokens > 0)
  assert.ok(result.ledger.some((entry) => entry.zone === 'kernel'))
  assert.ok(result.ledger.some((entry) => entry.zone === 'recent-turns'))
  assert.ok(result.ledger.some((entry) => entry.zone === 'tool-schemas'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/main/agent/context/ProviderRequestCompiler.test.ts`

Expected: fails because `ProviderRequestCompiler` does not exist.

- [ ] **Step 3: Implement behavior-preserving compiler skeleton**

Create `ProviderRequestCompiler.ts`:

```ts
import type { ModelMessage } from 'ai'

import { estimateContextUsage, type ContextUsageEstimate } from '@velaros-ai/core/utils/contextUsage'

import { ContextMemoryOS } from './ContextMemoryOS'
import type { ContextLedgerEntry } from './ContextLedger'

interface CompileProviderRequestInput {
  model: string
  systemPrompt: string
  messages: ModelMessage[]
  toolSchemaChars?: Record<string, number>
  contextWindow?: number
}

interface CompiledProviderRequest {
  system: string
  messages: ModelMessage[]
  ledger: ContextLedgerEntry[]
  estimate: ContextUsageEstimate
  decision: {
    okToSend: boolean
    pressureKind: 'none' | 'tokens' | 'payload' | 'tool-schema' | 'mixed'
    reason: string
  }
}

export class ProviderRequestCompiler {
  private readonly memoryOS = new ContextMemoryOS()

  public compile(input: CompileProviderRequestInput): CompiledProviderRequest {
    const classified = this.memoryOS.classify({
      systemPrompt: input.systemPrompt,
      messages: input.messages,
      toolSchemaChars: input.toolSchemaChars,
    })
    const extraEstimatedChars = Object.values(input.toolSchemaChars ?? {}).reduce(
      (total, value) => total + Math.max(0, value),
      0
    )
    const estimate = estimateContextUsage(input.model, input.systemPrompt, input.messages, {
      contextWindow: input.contextWindow,
      extraEstimatedChars,
      extraEstimatedTokens: Math.ceil(extraEstimatedChars / 4),
    })
    const ledger: ContextLedgerEntry[] = classified.blocks.map((block) => ({
      id: block.id,
      zone: block.zone,
      chars: block.chars,
      estimatedTokens: block.estimatedTokens,
      action: 'inline',
      reason: 'compiler skeleton preserves current provider payload',
    }))

    return {
      system: input.systemPrompt,
      messages: input.messages,
      ledger,
      estimate,
      decision: {
        okToSend: estimate.percent < 90,
        pressureKind: estimate.percent < 90 ? 'none' : 'mixed',
        reason: estimate.percent < 90
          ? 'compiled request is below skeleton send gate'
          : 'compiled request exceeds skeleton send gate',
      },
    }
  }
}
```

Update `index.ts`:

```ts
export * from './ProviderRequestCompiler'
```

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/test/main/agent/context/ProviderRequestCompiler.test.ts`

Expected: 1 pass.

## Task 3: Content-Addressed Payload References

**Files:**
- Create: `packages/agent-runtime/src/agent/context/ContextPayloadStore.ts`
- Create: `packages/agent-runtime/src/agent/context/ToolResultCanonicalizer.ts`
- Modify: `packages/agent-runtime/src/agent/context/index.ts`
- Test: `src/test/main/agent/context/ToolResultCanonicalizer.test.ts`

- [ ] **Step 1: Write failing duplicate payload test**

```ts
import assert from 'node:assert/strict'
import { test } from 'bun:test'

import {
  InMemoryContextPayloadStore,
  ToolResultCanonicalizer,
} from '@velaros-ai/agent-runtime/agent/context'

test('ToolResultCanonicalizer references duplicate serialized payloads by hash', async () => {
  const store = new InMemoryContextPayloadStore()
  const canonicalizer = new ToolResultCanonicalizer(store)

  const first = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_1',
    toolName: 'tool_find',
    serializedResult: '{"op":"find","pages":[]}',
  })
  const second = await canonicalizer.canonicalize({
    sessionId: 's1',
    toolCallId: 'call_2',
    toolName: 'tool_find',
    serializedResult: '{"op":"find","pages":[]}',
  })

  assert.equal(first.action, 'inline')
  assert.equal(second.action, 'dedupe-reference')
  assert.equal(second.visible.sameAsToolCallId, 'call_1')
  assert.equal((await store.listForSession('s1')).length, 1)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/main/agent/context/ToolResultCanonicalizer.test.ts`

Expected: fails because the canonicalizer does not exist.

- [ ] **Step 3: Implement in-memory payload store and canonicalizer**

Implementation requirements:

- Hash with `node:crypto` `sha256(serializedResult)`.
- Store one record per `sessionId + hash`.
- Return inline for the first small payload.
- Return `dedupe-reference` for later identical hashes.
- Return `reference` for payloads over the inline budget.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/test/main/agent/context/ToolResultCanonicalizer.test.ts`

Expected: duplicate payload test passes.

## Task 4: Model-Assisted Semantic Compression Primitive

**Files:**
- Create: `packages/agent-runtime/src/agent/context/SemanticCompressionPrompt.ts`
- Create: `packages/agent-runtime/src/agent/context/SemanticContextCompressor.ts`
- Modify: `packages/agent-runtime/src/agent/context/index.ts`
- Test: `src/test/main/agent/context/SemanticContextCompressor.test.ts`

- [ ] **Step 1: Write failing strict JSON validation test**

```ts
import assert from 'node:assert/strict'
import { test } from 'bun:test'

import { SemanticContextCompressor } from '@velaros-ai/agent-runtime/agent/context'

test('SemanticContextCompressor accepts strict summary JSON and exposes retained handles', async () => {
  const compressor = new SemanticContextCompressor({
    summarize: async () => JSON.stringify({
      summary: 'User wants context compiler refactor.',
      retainedHandles: ['tool:call_1'],
      droppedHandles: [],
      decisions: ['Use global memory zones.'],
      openTasks: ['Implement compiler skeleton.'],
      verificationState: ['No code verification yet.'],
      risks: ['Provider token estimates are approximate.'],
    }),
  })

  const result = await compressor.compress({
    targetChars: 2000,
    olderMessages: [{ role: 'user', content: 'long old context' }],
    payloadManifests: [{ handleId: 'tool:call_1', summary: 'tool payload' }],
    signal: new AbortController().signal,
  })

  assert.equal(result.ok, true)
  assert.match(result.summary, /context compiler/)
  assert.deepEqual(result.retainedHandles, ['tool:call_1'])
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/main/agent/context/SemanticContextCompressor.test.ts`

Expected: fails because compressor does not exist.

- [ ] **Step 3: Implement compressor with fallback**

Implementation requirements:

- Accept a summarizer callback for tests.
- Parse strict JSON.
- Validate arrays and string fields.
- If parsing fails or summary is too long, return deterministic fallback summary containing payload handles.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test src/test/main/agent/context/SemanticContextCompressor.test.ts`

Expected: strict JSON test passes.

## Task 5: Compiler Send Gate and Retry Integration

**Files:**
- Modify: `packages/agent-runtime/src/agent/SoloLoop.ts`
- Modify: `packages/agent-runtime/src/agent/QueryLoop.ts`
- Modify: `packages/agent-runtime/src/agent/StreamTurn.ts`
- Modify: `packages/agent-runtime/src/agent/QueryTurn.ts`
- Test: `src/test/main/agent/ContextCompilerRecovery.test.ts`

- [ ] **Step 1: Write failing send gate test**

```ts
import assert from 'node:assert/strict'
import { test } from 'bun:test'

import { ProviderRequestCompiler } from '@velaros-ai/agent-runtime/agent/context'

test('compiler blocks provider send when final compiled payload exceeds the gate', () => {
  const compiler = new ProviderRequestCompiler()
  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'x'.repeat(500_000) }],
    contextWindow: 50_000,
  })

  assert.equal(result.decision.okToSend, false)
  assert.notEqual(result.decision.pressureKind, 'none')
})
```

- [ ] **Step 2: Run test to verify it fails or exposes current skeleton limitation**

Run: `bun test src/test/main/agent/ContextCompilerRecovery.test.ts`

Expected: fails until send gate is stricter and wired through loop tests.

- [ ] **Step 3: Route stream/query request building through compiled request**

Implementation requirements:

- `StreamTurn` accepts compiled `system`, `messages`, and `tools`.
- `QueryTurn` accepts compiled `system`, `messages`, and `tools`.
- `SoloLoop` compiles before `executeStreamTurn`.
- `QueryLoop` compiles before `executeQueryTurn`.
- If `decision.okToSend` is false, apply the next degrade action without calling `streamText`.

- [ ] **Step 4: Run integration tests**

Run:

```bash
bun test src/test/main/agent/ContextCompilerRecovery.test.ts src/test/main/agent/ContextMemoryRecovery.test.ts
```

Expected: compiler recovery tests and existing recovery tests pass.

## Task 6: Empty Stream Context-Pressure Recovery

**Files:**
- Create: `packages/agent-runtime/src/agent/context/ContextPressureRecovery.ts`
- Modify: `packages/agent-runtime/src/agent/stream/Consumer.ts`
- Modify: `packages/agent-runtime/src/agent/StreamTurn.ts`
- Test: `src/test/main/agent/ContextPressureRecovery.test.ts`

- [ ] **Step 1: Write failing empty-stream classifier test**

```ts
import assert from 'node:assert/strict'
import { test } from 'bun:test'

import { classifyContextPressureSignal } from '@velaros-ai/agent-runtime/agent/context'

test('empty high-pressure stop stream is classified as recoverable context pressure', () => {
  const result = classifyContextPressureSignal({
    visibleChars: 0,
    toolCallCount: 0,
    finishReasons: ['stop'],
    outputTokens: 2,
    compiledPercent: 96,
  })

  assert.equal(result.recoverable, true)
  assert.equal(result.kind, 'context-pressure-empty-response')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/main/agent/ContextPressureRecovery.test.ts`

Expected: fails because classifier does not exist.

- [ ] **Step 3: Implement classifier and avoid replayable empty failure text**

Implementation requirements:

- High-pressure empty streams throw or return a recoverable signal to the loop.
- The display-only fallback text must not be appended as replayable history.
- The loop walks the same degrade ladder as explicit overflow.

- [ ] **Step 4: Run recovery tests**

Run:

```bash
bun test src/test/main/agent/ContextPressureRecovery.test.ts src/test/main/agent/ContextCompilerRecovery.test.ts
```

Expected: empty stream pressure is recoverable.

## Task 7: Debug UI Zone Telemetry

**Files:**
- Modify: `packages/core/src/types/index.ts`
- Modify: `src/renderer/src/components/debug/builders/ChatDebugModelContextBuilders.tsx`
- Modify: `src/renderer/src/i18n/messages/zh-CN.ts`
- Modify: `src/renderer/src/i18n/messages/en-US.ts`
- Test: `src/test/renderer/debug/contextCompilerTelemetry.test.ts`

- [ ] **Step 1: Write failing telemetry formatting test**

```ts
import assert from 'node:assert/strict'
import { test } from 'bun:test'

import { buildContextCompilerZoneSummary } from '../../../renderer/src/components/debug/builders/ChatDebugModelContextBuilders'

test('debug context compiler summary lists zone pressure and reclaim actions', () => {
  const text = buildContextCompilerZoneSummary('zh-CN', {
    zones: [
      { zone: 'tool-payloads', chars: 12000, limitChars: 8000, action: 'reference' },
      { zone: 'tool-schemas', chars: 4000, limitChars: 12000, action: 'inline' },
    ],
  })

  assert.match(text, /tool-payloads/)
  assert.match(text, /reference/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/renderer/debug/contextCompilerTelemetry.test.ts`

Expected: fails because debug formatter does not exist.

- [ ] **Step 3: Implement debug summary**

Implementation requirements:

- Show zone name, actual chars, limit chars, and action.
- Show top contributors by chars.
- Keep legacy debug context display available while compiler telemetry rolls out.

- [ ] **Step 4: Run renderer tests**

Run:

```bash
bun test src/test/renderer/debug/contextCompilerTelemetry.test.ts
bun run scripts:run typecheck:web
```

Expected: renderer test passes and web typecheck exits 0.

## Verification Bundle

Run after completing each phase:

```bash
bun test src/test/main/agent/context/ContextMemoryOS.test.ts
bun test src/test/main/agent/context/ProviderRequestCompiler.test.ts
bun test src/test/main/agent/context/ToolResultCanonicalizer.test.ts
bun test src/test/main/agent/context/SemanticContextCompressor.test.ts
bun test src/test/main/agent/ContextCompilerRecovery.test.ts
bun test src/test/main/agent/ContextPressureRecovery.test.ts
bun run scripts:run typecheck:node
bun run scripts:run typecheck:web
```

Expected final state:

- All listed tests pass.
- Node and web typechecks exit 0.
- Debug exports can identify per-zone growth and repeated payload savings.
- Provider send is gated by the compiled final payload, not a pre-send estimate on a different object.

## Self-Review

- Spec coverage: plan covers global zones, final payload compiler, content-addressed references, model-assisted compression, send gate, overflow retry, empty stream recovery, retrieval, and debug UI.
- Placeholder scan: no deferred placeholders; later-phase implementation details have explicit acceptance criteria and tests.
- Type consistency: zone names, compiler result names, and payload reference names match the design spec.
