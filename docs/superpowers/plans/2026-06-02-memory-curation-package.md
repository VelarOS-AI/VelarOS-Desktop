# Memory Curation Package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move memory curation, deterministic fallback, and merge policy into `packages/memory-knowledge` while keeping main process memory behavior stable.

**Architecture:** Extract deterministic curation and merge scoring into package modules first, prove package tests, then replace `src/main/memory/Curation.ts` with a desktop adapter over a package pipeline. `MemoryService` and memory tools keep their public contracts but share the same merge policy.

**Tech Stack:** TypeScript, Bun test, AI SDK model adapter interface, existing `MemoryDomain`, `MemoryUpsertInput`, and memory template metadata helpers.

---

## Scope

This plan implements the memory-management half of [`docs/superpowers/specs/2026-06-02-tool-memory-architecture-leap-design.md`](../specs/2026-06-02-tool-memory-architecture-leap-design.md). It does not change database schema, vector schema, renderer memory settings, or memory IPC.

## File Structure

- Create `packages/memory-knowledge/src/memory/curation/Types.ts`: normalized input, draft, options, result, and model adapter types.
- Create `packages/memory-knowledge/src/memory/curation/DeterministicCurator.ts`: redaction, fallback draft building, content splitting, compression, JSON/string helpers.
- Create `packages/memory-knowledge/src/memory/curation/MergePolicy.ts`: search query, scope extraction, overlap scoring, auto-merge decision, merged input building.
- Create `packages/memory-knowledge/src/memory/curation/Pipeline.ts`: orchestration over deterministic/model curator, merge policy, and `MemoryDomain`.
- Create `packages/memory-knowledge/src/memory/curation/index.ts`: package exports.
- Modify `packages/memory-knowledge/src/index.ts`: export curation modules.
- Modify `packages/memory-knowledge/src/MemoryTools.ts`: import shared merge helpers from curation package.
- Modify `src/main/memory/Curation.ts`: reduce to desktop adapter over package pipeline.
- Test `src/test/services/memory/MemoryCurationService.test.ts`: existing behavior stays green.
- Test `src/test/tools/collections/MemoryTools.test.ts`: memory tool behavior stays green.
- Create `src/test/domain/memory/MemoryCurationPipeline.test.ts`: package pipeline coverage.

### Task 1: Extract Deterministic Curation Helpers

**Files:**
- Create: `packages/memory-knowledge/src/memory/curation/Types.ts`
- Create: `packages/memory-knowledge/src/memory/curation/DeterministicCurator.ts`
- Create: `packages/memory-knowledge/src/memory/curation/index.ts`
- Modify: `packages/memory-knowledge/src/index.ts`
- Test: `src/test/domain/memory/MemoryCurationPipeline.test.ts`

- [ ] **Step 1: Write failing deterministic curation tests**

Create `src/test/domain/memory/MemoryCurationPipeline.test.ts`:

```ts
/**
 * @test-meta
 * title: 记忆整理流水线
 * summary: 领域 · 记忆：验证 package 级记忆整理流水线的确定性整理行为。
 * area: domain-memory
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildDeterministicMemoryDrafts,
  normalizeMemoryCurationInput,
} from '@velaros/memory-knowledge'

import { MemoryKinds } from '@velaros-ai/core/constants/storage'

test('deterministic memory curation redacts obvious secrets', () => {
  const input = normalizeMemoryCurationInput({
    kind: MemoryKinds.TASK,
    title: '部署环境记录',
    content:
      '部署时发现 API_KEY=sk-1234567890abcdefghijklmnop，password: super-secret-value，需要改为环境变量。',
  })

  const drafts = buildDeterministicMemoryDrafts(input, true)

  assert.equal(drafts.length, 1)
  assert.doesNotMatch(drafts[0]?.content ?? '', /sk-1234567890/)
  assert.doesNotMatch(drafts[0]?.content ?? '', /super-secret-value/)
  assert.match(drafts[0]?.content ?? '', /\[redacted/)
})

test('deterministic memory curation splits long input into bounded drafts', () => {
  const input = normalizeMemoryCurationInput({
    kind: MemoryKinds.PROJECT,
    title: '大型项目记忆',
    content: Array.from({ length: 24 }, (_, index) =>
      `## 主题 ${index + 1}\n这是一段需要保留但应该拆分边界的项目记忆内容。`.repeat(6)
    ).join('\n\n'),
  })

  const drafts = buildDeterministicMemoryDrafts(input, true)

  assert.ok(drafts.length > 1)
  drafts.forEach((draft) => {
    assert.ok(draft.content.length <= 1_900)
    assert.equal(typeof draft.metadata.boundary, 'string')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
bun test src/test/domain/memory/MemoryCurationPipeline.test.ts
```

Expected: FAIL because `normalizeMemoryCurationInput` and `buildDeterministicMemoryDrafts` are not exported.

- [ ] **Step 3: Add curation types**

Create `packages/memory-knowledge/src/memory/curation/Types.ts`:

```ts
import type { JsonObject, MemoryKind, MemoryRecord, MemoryUpsertInput } from '@velaros-ai/core/types'

export interface NormalizedMemoryCurationInput {
  id?: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  metadata: JsonObject
}

export interface CuratedMemoryDraft {
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  metadata: JsonObject
}

export interface MemoryCurationWriteOptions {
  allowSplit?: boolean
  curationSource?: string
  useModelCuration?: boolean
}

export interface MemoryCurationWriteResult {
  primary: MemoryRecord
  records: MemoryRecord[]
}

export type MemoryCurationModelAdapter = (input: {
  prompt: string
  abortSignal: AbortSignal
}) => Promise<string>

export interface MemoryCurationPipelineOptions {
  modelAdapter?: MemoryCurationModelAdapter
  now?: () => number
  createId?: () => string
}

export type MemoryCurationUpsertInput = MemoryUpsertInput
```

- [ ] **Step 4: Add deterministic curation implementation**

Create `packages/memory-knowledge/src/memory/curation/DeterministicCurator.ts`:

```ts
import { buildMemoryTemplateMetadata } from '@velaros-ai/core/memory/memoryTemplateContract'
import { isMemoryKind } from '@velaros-ai/core/constants/storage'
import type { JsonObject, MemoryKind, MemoryUpsertInput } from '@velaros-ai/core/types'

import type { CuratedMemoryDraft, NormalizedMemoryCurationInput } from './Types'

export const CurationMaxMemories = 6
export const CurationMaxTitleChars = 96
export const CurationMaxSummaryChars = 220
export const CurationMaxContentChars = 1_900
export const CurationSplitThresholdChars = 2_600

function normalizeJsonObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {}
}

function normalizeTags(values: string[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const tag = value.trim()
    const key = tag.toLowerCase()
    if (!tag || seen.has(key)) continue
    seen.add(key)
    result.push(tag)
  }
  return result
}

function truncateText(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`
}

function sanitizeMemoryContent(content: string): string {
  return content
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      '[redacted-private-key]'
    )
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted-api-key]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, 'Bearer [redacted-token]')
    .replace(
      /\b(api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd)\s*[:=]\s*["']?[^"'\s,;，。]+/gi,
      '$1=[redacted]'
    )
}

function summarizeText(value: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized ? truncateText(normalized, CurationMaxSummaryChars) : '可长期复用的记忆。'
}

function mergeUniqueStrings(values: Array<string | undefined>, limit: number): string[] {
  const merged: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const normalized = value?.trim()
    const key = normalized?.toLowerCase()
    if (!normalized || !key || seen.has(key)) continue
    seen.add(key)
    merged.push(normalized)
    if (merged.length >= limit) break
  }
  return merged
}

function compressContent(content: string, maxLength: number): string {
  const normalizedLines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => !line.isBlank)
  const compacted = mergeUniqueStrings(normalizedLines, 80).join('\n') || content.replace(/\s+/g, ' ').trim()
  return truncateText(compacted, maxLength)
}

function splitOversizedBlock(block: string, maxLength: number): string[] {
  const chunks: string[] = []
  for (let index = 0; index < block.length; index += maxLength) {
    chunks.push(block.slice(index, index + maxLength).trim())
  }
  return chunks
}

function splitContentIntoBoundedChunks(content: string, maxLength: number): string[] {
  const blocks = content
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => !block.isBlank)
    .flatMap((block) => block.length > maxLength ? splitOversizedBlock(block, maxLength) : [block])
  const chunks: string[] = []
  let current = ''
  for (const block of blocks) {
    const next = current ? `${current}\n\n${block}` : block
    if (next.length <= maxLength) {
      current = next
    } else {
      if (!current.isBlank) chunks.push(current)
      current = block
    }
  }
  if (!current.isBlank) chunks.push(current)
  return chunks.length ? chunks : [truncateText(content, maxLength)]
}

function extractBoundaryLabel(chunk: string, index: number): string {
  const heading = chunk
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => !line.isBlank)
  return heading ? truncateText(heading, 80) : `part-${index + 1}`
}

function splitLongDraft(draft: CuratedMemoryDraft): CuratedMemoryDraft[] {
  const chunks = splitContentIntoBoundedChunks(draft.content, CurationMaxContentChars)
  const total = Math.min(chunks.length, CurationMaxMemories)
  return chunks.slice(0, CurationMaxMemories).map((chunk, index) => {
    const boundary = extractBoundaryLabel(chunk, index)
    return {
      ...draft,
      title: truncateText(`${draft.title}（${index + 1}/${total}）`, CurationMaxTitleChars),
      summary: truncateText(`${draft.summary || draft.title}：${boundary}`, CurationMaxSummaryChars),
      content: compressContent(chunk, CurationMaxContentChars),
      metadata: {
        ...draft.metadata,
        boundary,
      },
    }
  })
}

export function normalizeMemoryCurationInput(input: MemoryUpsertInput): NormalizedMemoryCurationInput {
  const title = input.title.trim()
  const content = sanitizeMemoryContent(input.content.trim())
  if (title.isBlank) throw new Error('记忆标题不能为空')
  if (content.isBlank) throw new Error('记忆内容不能为空')
  const kind: MemoryKind = isMemoryKind(input.kind) ? input.kind : 'session'
  const tags = normalizeTags(input.tags ?? [])

  return {
    id: input.id?.trim() || undefined,
    kind,
    title,
    summary: input.summary?.trim() ?? '',
    content,
    source: input.source?.trim() ?? '',
    tags,
    metadata: buildMemoryTemplateMetadata({
      metadata: normalizeJsonObject(input.metadata),
      kind,
      title,
      content,
      source: input.source?.trim() ?? '',
      tags,
    }),
  }
}

export function buildDeterministicMemoryDrafts(
  input: NormalizedMemoryCurationInput,
  allowSplit: boolean
): CuratedMemoryDraft[] {
  const draft: CuratedMemoryDraft = {
    kind: input.kind,
    title: input.title,
    summary: input.summary || summarizeText(input.content),
    content: input.content,
    source: input.source,
    tags: input.tags,
    metadata: input.metadata,
  }

  if (allowSplit && input.content.length > CurationSplitThresholdChars) {
    return splitLongDraft(draft)
  }

  return [
    {
      ...draft,
      content: compressContent(draft.content, CurationMaxContentChars),
    },
  ]
}
```

- [ ] **Step 5: Export curation helpers**

Create `packages/memory-knowledge/src/memory/curation/index.ts`:

```ts
export * from './DeterministicCurator'
export * from './Types'
```

Modify `packages/memory-knowledge/src/index.ts`:

```ts
export * from './memory/curation'
```

Place the export near the existing `export * from './memory/domain'` line.

- [ ] **Step 6: Run deterministic curation tests**

Run:

```bash
bun test src/test/domain/memory/MemoryCurationPipeline.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit Task 1**

Run:

```bash
git add packages/memory-knowledge/src/memory/curation src/test/domain/memory/MemoryCurationPipeline.test.ts packages/memory-knowledge/src/index.ts
git commit -m "feat: extract deterministic memory curation"
```

### Task 2: Extract Shared Merge Policy

**Files:**
- Create: `packages/memory-knowledge/src/memory/curation/MergePolicy.ts`
- Modify: `packages/memory-knowledge/src/memory/curation/index.ts`
- Test: `src/test/domain/memory/MemoryCurationPipeline.test.ts`

- [ ] **Step 1: Add merge policy tests**

Extend the existing `@velaros/memory-knowledge` import at the top of `src/test/domain/memory/MemoryCurationPipeline.test.ts`:

```ts
import {
  buildDeterministicMemoryDrafts,
  buildMergedMemoryInput,
  findAutoMergeCandidate,
  normalizeMemoryCurationInput,
  type MemoryMergeCandidate,
} from '@velaros/memory-knowledge'
```

Then append these helpers and tests to the file:

```ts
function createMergeCandidate(overrides: Partial<MemoryMergeCandidate> = {}): MemoryMergeCandidate {
  return {
    id: 'memory-1',
    kind: MemoryKinds.USER,
    title: '用户编辑器偏好',
    summary: '用户偏好使用 Cursor。',
    content: '用户偏好使用 Cursor 作为默认编辑器。',
    source: 'chat',
    tags: ['preference'],
    metadata: { sourceSessionId: 'original-session' },
    score: 1,
    matchType: 'text' as any,
    snippet: '用户偏好使用 Cursor。',
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: 1,
    updatedAt: 1,
    lastAccessedAt: 1,
    ...overrides,
  }
}

test('merge policy selects exact title auto-merge candidates', () => {
  const decision = findAutoMergeCandidate(
    {
      kind: MemoryKinds.USER,
      title: '用户编辑器偏好',
      content: '用户偏好使用 Cursor，并希望相关说明简洁。',
      tags: ['preference', 'editor'],
    },
    [createMergeCandidate()]
  )

  assert.equal(decision?.existing.id, 'memory-1')
  assert.equal(decision?.reason, 'title-exact')
  assert.equal(decision?.confidence, 1)
})

test('merge policy preserves source session while recording merge metadata', () => {
  const merged = buildMergedMemoryInput(
    {
      kind: MemoryKinds.USER,
      title: '用户编辑器偏好',
      summary: '用户偏好 Cursor，并希望相关说明简洁。',
      content: '补充：回复设置相关问题时保持说明简洁。',
      tags: ['editor'],
      metadata: { lastMergeReason: 'title-exact' },
    },
    createMergeCandidate(),
    {
      reason: 'title-exact',
      confidence: 1,
    },
    {
      now: () => 123,
    }
  )

  assert.equal(merged.id, 'memory-1')
  assert.equal(merged.metadata?.sourceSessionId, 'original-session')
  assert.equal(merged.metadata?.lastMergeReason, 'title-exact')
  assert.equal(merged.metadata?.lastMergedAt, 123)
  assert.match(merged.content, /保持说明简洁/)
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```bash
bun test src/test/domain/memory/MemoryCurationPipeline.test.ts
```

Expected: FAIL because `findAutoMergeCandidate`, `buildMergedMemoryInput`, and `MemoryMergeCandidate` are not exported.

- [ ] **Step 3: Add merge policy implementation**

Create `packages/memory-knowledge/src/memory/curation/MergePolicy.ts`:

```ts
import type { MemoryRecord, MemorySearchResult, MemoryUpsertInput } from '@velaros-ai/core/types'

export interface MemoryMergeDecision {
  existing: MemoryRecord
  reason: string
  confidence: number
}

export type MemoryMergeCandidate = MemorySearchResult

export interface MemoryMergeBuildOptions {
  now?: () => number
}

export const AutoMergeCandidateLimit = 8
export const AutoMergeConfidenceThreshold = 0.82
export const CurationMergedContentMaxChars = 2_400

export function buildMemorySearchQuery(input: Pick<MemoryUpsertInput, 'title' | 'summary' | 'tags' | 'content'>): string {
  return [input.title, input.summary, input.tags?.join(' '), input.content.slice(0, 900)]
    .filter((part): part is string => !!part && !part.isBlank)
    .join('\n')
    .slice(0, 1_200)
}

export function normalizeMemoryMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeMemoryKeyText(value: string): string {
  return normalizeMemoryMatchText(value).replace(/\s+/g, '')
}

export function extractMemoryTokens(value: string): Set<string> {
  const tokens = new Set<string>()
  const words = normalizeMemoryMatchText(value).match(/[\p{L}\p{N}]+/gu) ?? []
  for (const word of words) {
    const hanChars = word.match(/\p{Script=Han}/gu) ?? []
    if (hanChars.length === 1) tokens.add(hanChars[0])
    for (let index = 0; index < hanChars.length - 1; index++) {
      tokens.add(`${hanChars[index]}${hanChars[index + 1]}`)
    }
    const nonHan = word.replace(/\p{Script=Han}/gu, '')
    if (nonHan.length >= 2) tokens.add(nonHan)
    if (!hanChars.length && word.length >= 2) tokens.add(word)
  }
  return tokens
}

export function calculateOverlapScore(left: string, right: string): number {
  const leftTokens = extractMemoryTokens(left)
  const rightTokens = extractMemoryTokens(right)
  if (!leftTokens.size || !rightTokens.size) return 0
  let intersection = 0
  for (const token of leftTokens) {
    if (rightTokens.has(token)) intersection += 1
  }
  return intersection / Math.min(leftTokens.size, rightTokens.size)
}

export function calculateTagOverlapScore(leftTags: string[] = [], rightTags: string[] = []): number {
  const left = new Set(leftTags.map((tag) => normalizeMemoryMatchText(tag)).filter(Boolean))
  const right = new Set(rightTags.map((tag) => normalizeMemoryMatchText(tag)).filter(Boolean))
  if (!left.size || !right.size) return 0
  let intersection = 0
  for (const tag of left) {
    if (right.has(tag)) intersection += 1
  }
  return intersection / Math.min(left.size, right.size)
}

export function containsComparableText(left: string, right: string): boolean {
  const normalizedLeft = normalizeMemoryKeyText(left)
  const normalizedRight = normalizeMemoryKeyText(right)
  if (normalizedLeft.length < 16 || normalizedRight.length < 16) return false
  return normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft)
}

export function scoreMemoryMergeCandidate(
  input: Pick<MemoryUpsertInput, 'title' | 'summary' | 'content' | 'tags'>,
  candidate: MemorySearchResult
): { confidence: number; reason: string } {
  const inputTitle = normalizeMemoryMatchText(input.title)
  const candidateTitle = normalizeMemoryMatchText(candidate.title)
  if (inputTitle && candidateTitle && inputTitle === candidateTitle) {
    return { confidence: 1, reason: 'title-exact' }
  }
  const titleOverlap = calculateOverlapScore(input.title, candidate.title)
  const topicOverlap = calculateOverlapScore(
    [input.title, input.summary ?? ''].join('\n'),
    [candidate.title, candidate.summary].join('\n')
  )
  const bodyOverlap = calculateOverlapScore(
    input.content,
    [candidate.summary, candidate.content].join('\n')
  )
  const tagOverlap = calculateTagOverlapScore(input.tags, candidate.tags)
  if (containsComparableText(input.content, candidate.content)) {
    return { confidence: 0.9, reason: 'content-contained' }
  }
  if (titleOverlap >= 0.82 && candidate.score >= 0.45) {
    return { confidence: 0.92, reason: 'title-overlap' }
  }
  const lexicalOverlap = Math.max(titleOverlap, topicOverlap, bodyOverlap * 0.75)
  return {
    confidence: candidate.score * 0.58 + lexicalOverlap * 0.32 + tagOverlap * 0.1,
    reason:
      tagOverlap > 0 && lexicalOverlap >= 0.45
        ? 'search-and-tag-overlap'
        : 'search-and-text-overlap',
  }
}

export function findAutoMergeCandidate(
  input: Pick<MemoryUpsertInput, 'kind' | 'title' | 'summary' | 'content' | 'tags'>,
  candidates: MemorySearchResult[]
): MemoryMergeDecision | null {
  const scored = candidates
    .filter((candidate) => candidate.kind === input.kind)
    .map((candidate) => ({
      candidate,
      ...scoreMemoryMergeCandidate(input, candidate),
    }))
    .sort((left, right) => right.confidence - left.confidence)
  const best = scored[0]
  if (!best || best.confidence < AutoMergeConfidenceThreshold) return null
  return {
    existing: best.candidate,
    reason: best.reason,
    confidence: best.confidence,
  }
}

function mergeUniqueStrings(values: Array<string | undefined>, limit: number): string[] {
  const merged: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const normalized = value?.trim()
    const key = normalized ? normalizeMemoryMatchText(normalized) : ''
    if (!normalized || !key || seen.has(key)) continue
    seen.add(key)
    merged.push(normalized)
    if (merged.length >= limit) break
  }
  return merged
}

function truncateText(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`
}

export function mergeMemorySummary(existingSummary: string, incomingSummary = ''): string {
  const existing = existingSummary.trim()
  const incoming = incomingSummary.trim()
  if (!existing) return incoming
  if (!incoming) return existing
  const existingKey = normalizeMemoryKeyText(existing)
  const incomingKey = normalizeMemoryKeyText(incoming)
  if (existingKey.includes(incomingKey)) return existing
  if (incomingKey.includes(existingKey)) return incoming
  return incoming
}

export function mergeMemoryContent(existingContent: string, incomingContent: string): string {
  const existing = existingContent.trim()
  const incoming = incomingContent.trim()
  if (!existing) return incoming
  if (!incoming) return existing
  const existingKey = normalizeMemoryKeyText(existing)
  const incomingKey = normalizeMemoryKeyText(incoming)
  if (existingKey.includes(incomingKey)) return existing
  if (incomingKey.includes(existingKey)) return incoming
  const existingLineKeys = new Set(
    existing
      .split(/\r?\n/)
      .map((line) => normalizeMemoryKeyText(line))
      .filter((line) => line.length > 0)
  )
  const incomingLines = incoming
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      const key = normalizeMemoryKeyText(line)
      return key.length > 0 && !existingLineKeys.has(key)
    })
  return incomingLines.length
    ? [existing, '补充更新', incomingLines.join('\n')].join('\n\n')
    : existing
}

export function buildMergedMemoryInput(
  input: MemoryUpsertInput,
  existing: MemoryRecord,
  decision: Pick<MemoryMergeDecision, 'reason' | 'confidence'>,
  options: MemoryMergeBuildOptions = {}
): MemoryUpsertInput {
  const now = options.now?.() ?? Date.now()
  return {
    id: existing.id,
    kind: input.kind,
    title: input.title,
    summary: mergeMemorySummary(existing.summary, input.summary),
    content: truncateText(mergeMemoryContent(existing.content, input.content), CurationMergedContentMaxChars),
    source: input.source?.trim() || existing.source,
    tags: mergeUniqueStrings([...(existing.tags ?? []), ...(input.tags ?? [])], 24),
    metadata: {
      ...existing.metadata,
      ...(input.metadata ?? {}),
      sourceSessionId: existing.metadata.sourceSessionId ?? input.metadata?.sourceSessionId,
      lastMergedAt: now,
      lastMergeReason: decision.reason,
      lastMergeConfidence: Number(decision.confidence.toFixed(3)),
    },
  }
}
```

- [ ] **Step 4: Export merge policy**

Modify `packages/memory-knowledge/src/memory/curation/index.ts`:

```ts
export * from './DeterministicCurator'
export * from './MergePolicy'
export * from './Types'
```

- [ ] **Step 5: Run merge policy tests**

Run:

```bash
bun test src/test/domain/memory/MemoryCurationPipeline.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit Task 2**

Run:

```bash
git add packages/memory-knowledge/src/memory/curation/MergePolicy.ts packages/memory-knowledge/src/memory/curation/index.ts src/test/domain/memory/MemoryCurationPipeline.test.ts
git commit -m "feat: extract memory merge policy"
```

### Task 3: Add Package Curation Pipeline

**Files:**
- Create: `packages/memory-knowledge/src/memory/curation/Pipeline.ts`
- Modify: `packages/memory-knowledge/src/memory/curation/index.ts`
- Test: `src/test/domain/memory/MemoryCurationPipeline.test.ts`

- [ ] **Step 1: Add pipeline write tests**

Extend the existing imports at the top of `src/test/domain/memory/MemoryCurationPipeline.test.ts`:

```ts
import {
  buildDeterministicMemoryDrafts,
  buildMergedMemoryInput,
  findAutoMergeCandidate,
  MemoryCurationPipeline,
  normalizeMemoryCurationInput,
  type MemoryMergeCandidate,
} from '@velaros/memory-knowledge'
import type { MemoryRecord, MemoryUpsertInput } from '@velaros-ai/core/types'
```

Then append this test to the file:

```ts
function createMemoryRecord(input: MemoryUpsertInput, id = input.id ?? 'memory-id'): MemoryRecord {
  const now = Date.now()
  return {
    id,
    kind: input.kind,
    title: input.title,
    summary: input.summary ?? '',
    content: input.content,
    source: input.source ?? '',
    tags: input.tags ?? [],
    metadata: input.metadata ?? {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
  }
}

test('memory curation pipeline writes split fallback drafts with curation metadata', async () => {
  const savedInputs: MemoryUpsertInput[] = []
  const pipeline = new MemoryCurationPipeline(
    {
      searchMemories: async () => [],
      upsertMemory: async (input: MemoryUpsertInput) => {
        savedInputs.push(input)
        return createMemoryRecord(input, `memory-${savedInputs.length}`)
      },
    } as any,
    {
      createId: () => 'split-group-id',
      now: () => 123,
    }
  )
  const result = await pipeline.upsertCuratedMemory(
    {
      kind: MemoryKinds.PROJECT,
      title: '大型项目记忆',
      content: Array.from({ length: 24 }, (_, index) =>
        `## 主题 ${index + 1}\n这是一段需要保留但应该拆分边界的项目记忆内容。`.repeat(6)
      ).join('\n\n'),
      metadata: { workspaceRoot: '/repo/app' },
    },
    {
      useModelCuration: false,
      curationSource: 'test',
    }
  )

  assert.ok(result.records.length > 1)
  assert.equal(savedInputs[0]?.metadata?.curationGroupId, 'split-group-id')
  assert.equal(savedInputs[0]?.metadata?.curatedAt, 123)
  assert.equal(savedInputs[0]?.metadata?.workspaceRoot, '/repo/app')
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
bun test src/test/domain/memory/MemoryCurationPipeline.test.ts
```

Expected: FAIL because `MemoryCurationPipeline` is not exported.

- [ ] **Step 3: Add pipeline implementation**

Create `packages/memory-knowledge/src/memory/curation/Pipeline.ts`:

```ts
import { randomUUID } from 'node:crypto'

import type { MemoryDomain } from '../domain'
import type { MemoryRecord, MemoryUpsertInput } from '@velaros-ai/core/types'
import { isMemoryKind } from '@velaros-ai/core/constants/storage'
import { buildMemoryTemplateMetadata } from '@velaros-ai/core/memory/memoryTemplateContract'

import {
  buildDeterministicMemoryDrafts,
  normalizeMemoryCurationInput,
} from './DeterministicCurator'
import {
  AutoMergeCandidateLimit,
  buildMemorySearchQuery,
  buildMergedMemoryInput,
  findAutoMergeCandidate,
} from './MergePolicy'
import type {
  CuratedMemoryDraft,
  MemoryCurationPipelineOptions,
  MemoryCurationWriteOptions,
  MemoryCurationWriteResult,
  NormalizedMemoryCurationInput,
} from './Types'

function normalizeDrafts(
  drafts: CuratedMemoryDraft[],
  input: NormalizedMemoryCurationInput,
  allowSplit: boolean
): CuratedMemoryDraft[] {
  const sourceDrafts = drafts.length ? drafts : buildDeterministicMemoryDrafts(input, allowSplit)
  return sourceDrafts.slice(0, allowSplit ? 6 : 1)
}

export class MemoryCurationPipeline {
  constructor(
    private readonly memoryDomainService: Pick<MemoryDomain, 'searchMemories' | 'upsertMemory'>,
    private readonly options: MemoryCurationPipelineOptions = {}
  ) {}

  public async upsertCuratedMemory(
    input: MemoryUpsertInput,
    options: MemoryCurationWriteOptions = {}
  ): Promise<MemoryCurationWriteResult> {
    const baseInput = normalizeMemoryCurationInput(input)
    const allowSplit = options.allowSplit ?? !baseInput.id
    const drafts = normalizeDrafts(await this.buildDrafts(baseInput, allowSplit, options), baseInput, allowSplit)
    const splitGroupId = !baseInput.id && drafts.length > 1 ? this.createId() : ''
    const savedRecords: MemoryRecord[] = []

    for (const [index, draft] of drafts.entries()) {
      const upsertInput = this.buildCuratedUpsertInput({
        baseInput,
        draft,
        index,
        count: drafts.length,
        splitGroupId,
        curationSource: options.curationSource,
      })
      const writeInput = upsertInput.id
        ? upsertInput
        : await this.resolveMergedMemoryInput(upsertInput, new Set(savedRecords.map((record) => record.id)))
      const record = await this.memoryDomainService.upsertMemory(writeInput)
      savedRecords.push(record)
    }

    const primary = savedRecords[0]
    if (!primary) throw new Error('没有可保存的记忆内容。')
    return { primary, records: savedRecords }
  }

  private createId(): string {
    return this.options.createId?.() ?? randomUUID()
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private async buildDrafts(
    input: NormalizedMemoryCurationInput,
    allowSplit: boolean,
    options: MemoryCurationWriteOptions
  ): Promise<CuratedMemoryDraft[]> {
    if (options.useModelCuration === false || !this.options.modelAdapter) {
      return buildDeterministicMemoryDrafts(input, allowSplit)
    }

    try {
      const text = await this.options.modelAdapter({
        prompt: this.buildCurationPrompt(input, allowSplit),
        abortSignal: new AbortController().signal,
      })
      return this.parseModelDrafts(text, input)
    } catch {
      return buildDeterministicMemoryDrafts(input, allowSplit)
    }
  }

  private buildCurationPrompt(input: NormalizedMemoryCurationInput, allowSplit: boolean): string {
    return [
      allowSplit
        ? '请把下面的原始记忆输入清洗为 1-6 条记忆。'
        : '请把下面的原始记忆输入清洗为 1 条记忆，不要拆分。',
      '只返回 JSON：{"memories":[{"kind":"project","title":"...","summary":"...","content":"...","tags":["..."],"metadataPatch":{}}]}',
      JSON.stringify({
        kind: input.kind,
        title: input.title,
        summary: input.summary,
        source: input.source,
        tags: input.tags,
        metadata: input.metadata,
        content: input.content.slice(0, 32_000),
      }),
    ].join('\n')
  }

  private parseModelDrafts(rawText: string, input: NormalizedMemoryCurationInput): CuratedMemoryDraft[] {
    const jsonStart = rawText.indexOf('{')
    const jsonEnd = rawText.lastIndexOf('}')
    if (jsonStart < 0 || jsonEnd < jsonStart) {
      return []
    }
    const parsed = JSON.parse(rawText.slice(jsonStart, jsonEnd + 1))
    const memories = Array.isArray(parsed.memories) ? parsed.memories : [parsed]
    return memories
      .filter((memory): memory is Record<string, unknown> => !!memory && typeof memory === 'object')
      .map((memory) => {
        const kind = typeof memory.kind === 'string' && isMemoryKind(memory.kind)
          ? memory.kind
          : input.kind
        const title = typeof memory.title === 'string' && !memory.title.isBlank ? memory.title : input.title
        const content = typeof memory.content === 'string' && !memory.content.isBlank ? memory.content : input.content
        const source = typeof memory.source === 'string' ? memory.source : input.source
        const tags = Array.isArray(memory.tags)
          ? memory.tags.filter((tag): tag is string => typeof tag === 'string')
          : input.tags
        const metadataPatch =
          memory.metadataPatch && typeof memory.metadataPatch === 'object' && !Array.isArray(memory.metadataPatch)
            ? memory.metadataPatch
            : {}

        return {
          kind,
          title,
          summary: typeof memory.summary === 'string' ? memory.summary : input.summary,
          content,
          source,
          tags,
          metadata: buildMemoryTemplateMetadata({
            metadata: {
              ...input.metadata,
              ...metadataPatch,
            },
            kind,
            title,
            content,
            source,
            tags,
            category: memory.memoryCategory,
            subtype: memory.memorySubtype,
            confidence: memory.confidence,
            sensitivity: memory.sensitivity,
            evidence: memory.evidence ?? (metadataPatch as Record<string, unknown>).evidence,
            expiresAt: memory.expiresAt ?? (metadataPatch as Record<string, unknown>).expiresAt,
            reviewAfter: memory.reviewAfter ?? (metadataPatch as Record<string, unknown>).reviewAfter,
            mergeKey: memory.mergeKey ?? (metadataPatch as Record<string, unknown>).mergeKey,
          }),
        }
      })
  }

  private buildCuratedUpsertInput(args: {
    baseInput: NormalizedMemoryCurationInput
    draft: CuratedMemoryDraft
    index: number
    count: number
    splitGroupId: string
    curationSource?: string
  }): MemoryUpsertInput {
    const { baseInput, draft, index, count, splitGroupId, curationSource } = args
    return {
      id: baseInput.id && index === 0 ? baseInput.id : undefined,
      kind: draft.kind,
      title: draft.title,
      summary: draft.summary,
      content: draft.content,
      source: draft.source,
      tags: draft.tags,
      metadata: {
        ...baseInput.metadata,
        ...draft.metadata,
        curatedAt: this.now(),
        curationVersion: 1,
        curationSource,
        ...(count > 1
          ? {
              curationGroupId: splitGroupId,
              curationPartIndex: index + 1,
              curationPartCount: count,
            }
          : {}),
      },
    }
  }

  private async resolveMergedMemoryInput(
    input: MemoryUpsertInput,
    excludeMemoryIds: Set<string>
  ): Promise<MemoryUpsertInput> {
    const query = buildMemorySearchQuery(input)
    if (query.isBlank) return input
    const metadata = input.metadata ?? {}
    const workspaceRoot = typeof metadata.workspaceRoot === 'string' ? metadata.workspaceRoot : undefined
    const taskKey = typeof metadata.taskKey === 'string' ? metadata.taskKey : undefined
    const candidates = (
      await this.memoryDomainService.searchMemories(query, {
        kinds: [input.kind],
        limit: AutoMergeCandidateLimit,
        workspaceRoot,
        taskKey,
      })
    ).filter((candidate) => !excludeMemoryIds.has(candidate.id))
    const decision = findAutoMergeCandidate(input, candidates)
    return decision
      ? buildMergedMemoryInput(input, decision.existing, decision, { now: () => this.now() })
      : input
  }
}
```

- [ ] **Step 4: Export pipeline**

Modify `packages/memory-knowledge/src/memory/curation/index.ts`:

```ts
export * from './DeterministicCurator'
export * from './MergePolicy'
export * from './Pipeline'
export * from './Types'
```

- [ ] **Step 5: Run package pipeline tests**

Run:

```bash
bun test src/test/domain/memory/MemoryCurationPipeline.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit Task 3**

Run:

```bash
git add packages/memory-knowledge/src/memory/curation/Pipeline.ts packages/memory-knowledge/src/memory/curation/index.ts src/test/domain/memory/MemoryCurationPipeline.test.ts
git commit -m "feat: add memory curation pipeline"
```

### Task 4: Replace Main Curation With Desktop Adapter

**Files:**
- Modify: `src/main/memory/Curation.ts`
- Test: `src/test/services/memory/MemoryCurationService.test.ts`

- [ ] **Step 1: Run current service tests before editing**

Run:

```bash
bun test src/test/services/memory/MemoryCurationService.test.ts
```

Expected: PASS. Record any failure output before editing; continue only after this baseline is green.

- [ ] **Step 2: Replace the service internals with pipeline delegation**

Replace the contents of `src/main/memory/Curation.ts` with:

```ts
import { streamText } from 'ai'

import {
  MemoryCurationPipeline,
  type MemoryCurationWriteOptions,
  type MemoryCurationWriteResult,
} from '@velaros/memory-knowledge'
import { AgentModelResolver } from '@velaros-ai/model-runtime'

import { AppError } from '@velaros-ai/core/error'
import type { MemoryDomain } from '@velaros/memory-knowledge'
import type { MemoryUpsertInput } from '@velaros-ai/core/types'

import type { ConfigService } from '../config/Service'

const log = Log.tag('MemoryCurationService')
const AiSdkMaxRetries = 0
const CurationModelTimeoutMs = 12_000
const CurationMaxGeneratedChars = 12_000

class MemoryCurationService {
  private readonly modelResolver = new AgentModelResolver()
  private readonly pipeline: MemoryCurationPipeline

  constructor(
    memoryDomainService: MemoryDomain,
    private readonly configService: ConfigService
  ) {
    this.pipeline = new MemoryCurationPipeline(memoryDomainService, {
      modelAdapter: async ({ prompt, abortSignal }) => this.generateCurationText(prompt, abortSignal),
    })
  }

  public async upsertCuratedMemory(
    input: MemoryUpsertInput,
    options: MemoryCurationWriteOptions = {}
  ): Promise<MemoryCurationWriteResult> {
    return this.pipeline.upsertCuratedMemory(input, options)
  }

  private async generateCurationText(prompt: string, abortSignal: AbortSignal): Promise<string> {
    try {
      const chatConfig = this.configService.chatConfig
      const systemConfig = this.configService.systemConfig
      const runtime = await this.modelResolver.resolve(chatConfig, systemConfig)
      const stream = streamText({
        model: runtime.provider(runtime.model, runtime.modelRequestOptions),
        system: [
          '你是生产环境的记忆清洗助手，负责把原始输入整理成边界清晰、可长期复用的记忆记录。',
          '只保留稳定事实、偏好、决策、约束、纠错、项目/任务上下文和未来可复用步骤；删除寒暄、重复、临时过程、猜测、密钥凭据和敏感原文。',
          '同一主题合并压缩成一条；不同主题拆成多条。每条记忆必须有单一主题和清楚边界。',
          '分层：session=本会话/短期过程，task=具体任务，project=项目范围事实与约定，user=跨项目偏好；禁止输出 knowledge 等非列枚举值。',
          '使用原输入的主要语言输出。只返回严格 JSON，不要输出 Markdown 代码块或额外解释。',
        ].join('\n'),
        messages: [{ role: 'user', content: prompt }],
        maxRetries: AiSdkMaxRetries,
        abortSignal,
        onError: () => undefined,
      })
      let text = ''
      for await (const chunk of stream.textStream) {
        text += chunk
        if (text.length > CurationMaxGeneratedChars) break
      }
      return text
    } catch (error) {
      log.warn('模型清洗记忆失败，使用确定性兜底', {
        error: AppError.getMessage(error),
      })
      throw error
    }
  }
}

export { MemoryCurationService }
export type { MemoryCurationWriteOptions, MemoryCurationWriteResult }
```

- [ ] **Step 3: Run service curation tests**

Run:

```bash
bun test src/test/services/memory/MemoryCurationService.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit Task 4**

Run:

```bash
git add src/main/memory/Curation.ts packages/memory-knowledge/src/memory/curation/Pipeline.ts
git commit -m "refactor: delegate memory curation to package pipeline"
```

### Task 5: Make Memory Tools Use Shared Merge Policy

**Files:**
- Modify: `packages/memory-knowledge/src/MemoryTools.ts`
- Modify: `packages/memory-knowledge/src/Memory.tool.ts`
- Test: `src/test/tools/collections/MemoryTools.test.ts`

- [ ] **Step 1: Run current memory tool tests before editing**

Run:

```bash
bun test src/test/tools/collections/MemoryTools.test.ts
```

Expected: PASS. Record any failure output before editing; continue only after this baseline is green.

- [ ] **Step 2: Replace duplicate helper exports in `MemoryTools.ts`**

Modify `packages/memory-knowledge/src/MemoryTools.ts` so the shared functions are imported and re-exported from curation:

```ts
export {
  AutoMergeCandidateLimit,
  AutoMergeConfidenceThreshold,
  buildMemorySearchQuery,
  buildMergedMemoryInput,
  calculateOverlapScore,
  calculateTagOverlapScore,
  containsComparableText,
  extractMemoryTokens,
  findAutoMergeCandidate,
  mergeMemoryContent,
  mergeMemorySummary,
  normalizeMemoryKeyText,
  normalizeMemoryMatchText,
  scoreMemoryMergeCandidate,
  type MemoryMergeDecision,
} from './memory/curation'
```

Keep the scope helpers in `MemoryTools.ts`:

```ts
buildSessionMemoryMetadata
resolveSaveMemoryScope
resolveSearchMemoryScope
applyMemoryScopeMetadata
ensureMemoryScopeCompatible
compactRelatedMemory
resolveMemoryMergeDecision
```

Update `resolveMemoryMergeDecision` to call the imported `findAutoMergeCandidate`.

- [ ] **Step 3: Update `Memory.tool.ts` merge call**

Replace the save path with:

```ts
const memoryInput = decision
  ? buildMergedMemoryInput(
      {
        kind: input.kind,
        title: input.title,
        summary: input.summary,
        content: input.content,
        source: input.source,
        tags: input.tags,
        metadata,
      },
      decision.existing,
      decision
    )
  : {
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      content: input.content,
      source: input.source,
      tags: input.tags,
      metadata,
    }
```

- [ ] **Step 4: Run memory tool tests**

Run:

```bash
bun test src/test/tools/collections/MemoryTools.test.ts src/test/domain/memory/MemoryCurationPipeline.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit Task 5**

Run:

```bash
git add packages/memory-knowledge/src/MemoryTools.ts packages/memory-knowledge/src/Memory.tool.ts src/test/tools/collections/MemoryTools.test.ts
git commit -m "refactor: share memory merge policy"
```

### Task 6: Update Memory Module Documentation

**Files:**
- Modify: `docs/modules/domain-memory-knowledge.md`
- Modify: `docs/architecture-map.md`

- [ ] **Step 1: Update memory module docs**

In `docs/modules/domain-memory-knowledge.md`, add this section after “职责”:

```md
## Curation Pipeline

记忆写入治理的业务核心位于 `packages/memory-knowledge/src/memory/curation/**`：

- `DeterministicCurator.ts`：输入归一化、脱敏、压缩和长内容拆分。
- `MergePolicy.ts`：搜索 query、相似度评分、自动合并决策和合并输入构造。
- `Pipeline.ts`：编排清洗、兜底、合并和最终写入。

`src/main/memory/Curation.ts` 只负责注入 desktop model adapter、配置和日志，不再承载业务算法。Memory tools 和 main service 共享同一套 merge policy。
```

- [ ] **Step 2: Update architecture map**

In `docs/architecture-map.md`, add this line in the memory package area:

```md
- Memory curation pipeline and merge policy: `packages/memory-knowledge/src/memory/curation/**`
```

- [ ] **Step 3: Run focused checks**

Run:

```bash
bun test src/test/domain/memory/MemoryCurationPipeline.test.ts src/test/services/memory/MemoryCurationService.test.ts src/test/tools/collections/MemoryTools.test.ts
bun run scripts:run check:architecture
```

Expected: PASS.

- [ ] **Step 4: Commit Task 6**

Run:

```bash
git add docs/modules/domain-memory-knowledge.md docs/architecture-map.md
git commit -m "docs: document memory curation package"
```

## Final Verification

- [ ] Run memory-focused tests:

```bash
bun test src/test/domain/memory src/test/services/memory src/test/tools/collections/MemoryTools.test.ts
```

Expected: PASS.

- [ ] Run node typecheck:

```bash
bun run scripts:run typecheck:node
```

Expected: PASS.

- [ ] Run architecture check:

```bash
bun run scripts:run check:architecture
```

Expected: PASS.
