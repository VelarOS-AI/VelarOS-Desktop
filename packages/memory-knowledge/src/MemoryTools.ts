import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type {
  MemoryKind,
  MemoryRecord,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@velaros/core/types'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { MemoryReadCapability, MemoryWriteCapability } from './Capabilities'
import type { VelaTool } from './Types'

/** 对模型开放的记忆类型 schema。 */
const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
])

/** 给记忆元数据补充当前 session 标识，便于后续按会话追溯来源。 */
function buildSessionMemoryMetadata(
  metadata: Record<string, unknown> | undefined,
  sessionId: string
): Record<string, unknown> {
  const normalizedSessionId = sessionId.trim()
  // 没有有效 sessionId 时保留原 metadata，不额外写空字段。
  if (normalizedSessionId.isBlank) {
    return metadata ?? {}
  }

  return {
    ...metadata,
    // 如果调用方已经传了有效 sessionId，就尊重调用方；否则填当前 session。
    sessionId: isNonBlankString(metadata?.sessionId) ? metadata.sessionId : normalizedSessionId,
    // sourceSessionId 用于保留最初产生这条记忆的会话。
    sourceSessionId: isNonBlankString(metadata?.sourceSessionId)
      ? metadata.sourceSessionId
      : normalizedSessionId,
  }
}

const AutoMergeCandidateLimit = 6
const AutoMergeConfidenceThreshold = 0.82

export interface SaveMemoryInput extends Record<string, unknown> {
  kind: MemoryKind
  title: string
  summary?: string
  content: string
  source?: string
  tags?: string[]
  metadata?: Record<string, unknown>
  workspaceRoot?: string
  taskKey?: string
  mergeWithMemoryId?: string
  upsertByTitle?: boolean
}

export interface SearchMemoriesInput extends Record<string, unknown> {
  query: string
  kinds?: MemoryKind[]
  limit?: number
  createdAfter?: string
  workspaceRoot?: string
  taskKey?: string
}

export interface ArchiveMemoryInput extends Record<string, unknown> {
  id: string
  reason?: string
}

interface MemoryMergeDecision {
  existing: MemoryRecord
  action: 'merged' | 'updated-by-title'
  reason: string
  confidence: number
}

interface MemoryScope {
  workspaceRoot?: string
  taskKey?: string
}

type MemoryToolContext = Parameters<VelaTool<SaveMemoryInput>['execute']>[1]

function readStringMetadata(metadata: Record<string, unknown> | undefined, key: string): string {
  const value = metadata?.[key]
  return trimmedStringOrEmpty(value)
}

function getActiveWorkspaceRoot(ctx: MemoryToolContext): string {
  return ctx.system.getOverview().activeWorkspaceRoot?.trim() ?? ''
}

function shouldDefaultWorkspaceScopeForKind(kind: MemoryKind): boolean {
  return kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
}

function resolveSaveMemoryScope(input: SaveMemoryInput, ctx: MemoryToolContext): MemoryScope {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const metadataWorkspaceRoot = readStringMetadata(input.metadata, 'workspaceRoot')
  const defaultWorkspaceRoot = shouldDefaultWorkspaceScopeForKind(input.kind)
    ? getActiveWorkspaceRoot(ctx)
    : ''
  const workspaceRoot = explicitWorkspaceRoot || metadataWorkspaceRoot || defaultWorkspaceRoot
  const taskKey = input.taskKey?.trim() || readStringMetadata(input.metadata, 'taskKey')

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

function shouldDefaultWorkspaceScopeForSearch(kinds: MemoryKind[] | undefined): boolean {
  return (
    !!kinds?.length &&
    kinds.every(
      (kind) =>
        kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
    )
  )
}

function resolveSearchMemoryScope(
  input: Pick<SearchMemoriesInput, 'kinds' | 'workspaceRoot' | 'taskKey'>,
  ctx: MemoryToolContext
): MemoryScope {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const defaultWorkspaceRoot = shouldDefaultWorkspaceScopeForSearch(input.kinds)
    ? getActiveWorkspaceRoot(ctx)
    : ''
  const workspaceRoot = explicitWorkspaceRoot || defaultWorkspaceRoot
  const taskKey = input.taskKey?.trim()

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

function applyMemoryScopeMetadata(
  metadata: Record<string, unknown>,
  scope: MemoryScope
): Record<string, unknown> {
  return {
    ...metadata,
    workspaceRoot: toOptional(scope.workspaceRoot),
    taskKey: toOptional(scope.taskKey),
  }
}

function ensureMemoryScopeCompatible(existing: MemoryRecord, scope: MemoryScope): void {
  if (!scope.workspaceRoot) {
    return
  }

  const existingWorkspaceRoot = readStringMetadata(existing.metadata, 'workspaceRoot')
  if (!existingWorkspaceRoot || existingWorkspaceRoot === scope.workspaceRoot) {
    return
  }

  throw new Error('mergeWithMemoryId 指向了其他工作区的记忆，已阻止跨项目合并。')
}

function buildMemorySearchQuery(input: SaveMemoryInput): string {
  return [input.title, input.summary, input.tags?.join(' '), input.content.slice(0, 900)]
    .filter((part): part is string => !!part && !part.isBlank)
    .join('\n')
    .slice(0, 1_200)
}

function normalizeMemoryMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeMemoryKeyText(value: string): string {
  return normalizeMemoryMatchText(value).replace(/\s+/g, '')
}

function extractMemoryTokens(value: string): Set<string> {
  const tokens = new Set<string>()
  const words = normalizeMemoryMatchText(value).match(/[\p{L}\p{N}]+/gu) ?? []

  for (const word of words) {
    const hanChars = word.match(/\p{Script=Han}/gu) ?? []
    if (hanChars.length === 1) {
      tokens.add(hanChars[0])
    }
    for (let index = 0; index < hanChars.length - 1; index++) {
      tokens.add(`${hanChars[index]}${hanChars[index + 1]}`)
    }

    const nonHan = word.replace(/\p{Script=Han}/gu, '')
    if (nonHan.length >= 2) {
      tokens.add(nonHan)
    } else if (!hanChars.length && word.length >= 2) {
      tokens.add(word)
    }
  }

  return tokens
}

function calculateOverlapScore(left: string, right: string): number {
  const leftTokens = extractMemoryTokens(left)
  const rightTokens = extractMemoryTokens(right)
  if (!leftTokens.size || !rightTokens.size) {
    return 0
  }

  let intersection = 0
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      intersection += 1
    }
  }

  return intersection / Math.min(leftTokens.size, rightTokens.size)
}

function calculateTagOverlapScore(leftTags: string[] = [], rightTags: string[] = []): number {
  const left = new Set(leftTags.map((tag) => normalizeMemoryMatchText(tag)).filter(Boolean))
  const right = new Set(rightTags.map((tag) => normalizeMemoryMatchText(tag)).filter(Boolean))
  if (!left.size || !right.size) {
    return 0
  }

  let intersection = 0
  for (const tag of left) {
    if (right.has(tag)) {
      intersection += 1
    }
  }

  return intersection / Math.min(left.size, right.size)
}

function containsComparableText(left: string, right: string): boolean {
  const normalizedLeft = normalizeMemoryKeyText(left)
  const normalizedRight = normalizeMemoryKeyText(right)
  if (normalizedLeft.length < 16 || normalizedRight.length < 16) {
    return false
  }

  return normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft)
}

function scoreMemoryMergeCandidate(
  input: SaveMemoryInput,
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
  const confidence = candidate.score * 0.58 + lexicalOverlap * 0.32 + tagOverlap * 0.1

  return {
    confidence,
    reason:
      tagOverlap > 0 && lexicalOverlap >= 0.45
        ? 'search-and-tag-overlap'
        : 'search-and-text-overlap',
  }
}

function findAutoMergeCandidate(
  input: SaveMemoryInput,
  candidates: MemorySearchResult[]
): Nullable<MemoryMergeDecision> {
  const scored = candidates
    .filter((candidate) => candidate.kind === input.kind)
    .map((candidate) => ({
      candidate,
      ...scoreMemoryMergeCandidate(input, candidate),
    }))
    .sort((left, right) => right.confidence - left.confidence)

  const best = scored.first
  if (!best || best.confidence < AutoMergeConfidenceThreshold) {
    return null
  }

  return {
    existing: best.candidate,
    action: 'merged',
    reason: best.reason,
    confidence: best.confidence,
  }
}

function mergeUniqueStrings(values: Array<string | undefined>, limit: number): string[] {
  const merged: string[] = []
  const seen = new Set<string>()

  for (const value of values) {
    const normalizedValue = value?.trim()
    if (!normalizedValue) {
      continue
    }

    const key = normalizeMemoryMatchText(normalizedValue)
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    merged.push(normalizedValue)
    if (merged.length >= limit) {
      break
    }
  }

  return merged
}

function mergeMemorySummary(existingSummary: string, incomingSummary = ''): string {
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

function mergeMemoryContent(existingContent: string, incomingContent: string): string {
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
      return !key.isEmpty && !existingLineKeys.has(key)
    })

  if (incomingLines.isEmpty) {
    return existing
  }

  return [existing, '补充更新', incomingLines.join('\n')].join('\n\n')
}

function mergeMemoryMetadata(
  existingMetadata: Record<string, unknown>,
  incomingMetadata: Record<string, unknown>,
  sessionId: string
): Record<string, unknown> {
  const existingSourceSessionId = existingMetadata.sourceSessionId
  const incomingSourceSessionId = incomingMetadata.sourceSessionId

  return {
    ...existingMetadata,
    ...incomingMetadata,
    sourceSessionId: isNonBlankString(existingSourceSessionId)
      ? existingSourceSessionId
      : incomingSourceSessionId,
    lastMergedSessionId: sessionId,
    lastMergedAt: Date.now(),
  }
}

function buildMergedMemoryInput(
  input: SaveMemoryInput,
  existing: MemoryRecord,
  metadata: Record<string, unknown>,
  sessionId: string
): MemoryUpsertInput {
  return {
    id: existing.id,
    kind: input.kind,
    title: input.title,
    summary: mergeMemorySummary(existing.summary, input.summary),
    content: mergeMemoryContent(existing.content, input.content),
    source: input.source?.trim() || existing.source,
    tags: mergeUniqueStrings([...(existing.tags ?? []), ...(input.tags ?? [])], 24),
    metadata: mergeMemoryMetadata(existing.metadata, metadata, sessionId),
  }
}

function compactRelatedMemory(candidate: MemorySearchResult) {
  return {
    id: candidate.id,
    kind: candidate.kind,
    title: candidate.title,
    summary: candidate.summary,
    score: candidate.score,
    matchType: candidate.matchType,
  }
}

async function resolveMemoryMergeDecision(
  input: SaveMemoryInput,
  ctx: MemoryToolContext,
  scope: MemoryScope
): Promise<{
  decision: Nullable<MemoryMergeDecision>
  candidates: MemorySearchResult[]
  searched: boolean
}> {
  const query = buildMemorySearchQuery(input)
  const candidates = query.isBlank
    ? []
    : await ctx.memory.searchMemories(query, {
        kinds: [input.kind],
        limit: AutoMergeCandidateLimit,
        workspaceRoot: scope.workspaceRoot,
        taskKey: scope.taskKey,
      })

  if (input.mergeWithMemoryId && !input.mergeWithMemoryId.isBlank) {
    const existing = await ctx.memory.getMemory(input.mergeWithMemoryId)
    if (existing.kind !== input.kind) {
      throw new Error('mergeWithMemoryId 指向的记忆类型与本次保存类型不一致。')
    }
    ensureMemoryScopeCompatible(existing, scope)

    return {
      decision: {
        existing,
        action: 'merged',
        reason: 'explicit-merge-id',
        confidence: 1,
      },
      candidates,
      searched: true,
    }
  }

  const autoMergeDecision = findAutoMergeCandidate(input, candidates)
  if (autoMergeDecision) {
    return { decision: autoMergeDecision, candidates, searched: true }
  }

  if (input.upsertByTitle) {
    const existing = await ctx.memory.listMemories({
      kinds: [input.kind],
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
    })
    const match = existing.find(
      (memory) => memory.title.trim().toLowerCase() === input.title.trim().toLowerCase()
    )
    if (match) {
      return {
        decision: {
          existing: match,
          action: 'updated-by-title',
          reason: 'title-exact-list-fallback',
          confidence: 1,
        },
        candidates,
        searched: true,
      }
    }
  }

  return { decision: null, candidates, searched: true }
}

const saveMemory: VelaTool<SaveMemoryInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description:
      '把可长期复用的信息保存到记忆中。' +
      '适用于稳定的用户偏好、项目事实、决策、纠错和任务上下文。' +
      '不要保存无意义寒暄或一次性填充内容。' +
      '保存前必须先考虑是否已有相关记忆：优先用 search_memories 查找同主题记忆，并在本工具传 mergeWithMemoryId 合并。' +
      '即使未传 mergeWithMemoryId，本工具也会自动搜索高置信候选并合并，避免堆积重复记忆。' +
      '如需覆盖同 kind+title 的已有记忆，仍可传 upsertByTitle=true。',
  }),
  schema: z.object({
    kind: memoryKindSchema.describe('记忆类型：session、user、project 或 task'),
    title: z.string().min(1).describe('记忆的简短标题'),
    summary: z.string().optional().describe('可选的简明摘要'),
    content: z.string().min(1).describe('需要持久化保存的完整内容'),
    source: z.string().optional().describe('可选来源，例如 "chat" 或 "user request"'),
    tags: z.array(z.string()).optional().describe('便于后续检索的可选标签'),
    metadata: z.record(z.string(), z.unknown()).optional().describe('可选的结构化元数据'),
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        '可选的项目工作区根目录；session/project/task 记忆会默认使用当前激活工作区，用于不同项目的区域自治'
      ),
    taskKey: z
      .string()
      .optional()
      .describe('可选任务键；用于把同一项目内的任务记忆限定到具体任务主题'),
    mergeWithMemoryId: z
      .string()
      .optional()
      .describe(
        '如果 search_memories 已找到同主题记忆，传入该记忆 id；工具会把新内容合并进它，而不是新建重复记忆'
      ),
    upsertByTitle: z
      .boolean()
      .optional()
      .describe('兼容旧流程：为 true 时若已存在相同 kind+title 的记忆则合并更新；默认 false'),
  }),
  permissions: ['memory:write'],
  capabilities: MemoryWriteCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scope = resolveSaveMemoryScope(input, ctx)
    const metadata = applyMemoryScopeMetadata(
      buildSessionMemoryMetadata(input.metadata, ctx.sessionId),
      scope
    )
    const { decision, candidates, searched } = await resolveMemoryMergeDecision(input, ctx, scope)

    const memoryInput = decision
      ? buildMergedMemoryInput(input, decision.existing, metadata, ctx.sessionId)
      : {
          kind: input.kind,
          title: input.title,
          summary: input.summary,
          content: input.content,
          source: input.source,
          tags: input.tags,
          metadata,
        }

    const memory = await ctx.memory.upsertMemory(memoryInput)

    return {
      saved: true,
      action: decision?.action ?? 'created',
      searchedBeforeWrite: searched,
      mergedMemoryId: toNullable(decision?.existing.id),
      mergeReason: toNullable(decision?.reason),
      mergeConfidence: toNullable(decision?.confidence),
      relatedCandidates: candidates.slice(0, 3).map(compactRelatedMemory),
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      memory,
    }
  },
}

const searchMemories: VelaTool<SearchMemoriesInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description:
      '按语义和文本相关性搜索已保存的记忆。' +
      '当答案可能已经在记忆里时，先用它搜索，不要直接再次询问用户。' +
      '记忆积累后可能存在过期条目，需要只召回近期记忆时可传 createdAfter 过滤。' +
      '检索项目或任务记忆时应传 workspaceRoot；若只检索 project/task 且省略 workspaceRoot，会默认使用当前激活工作区。',
  }),
  schema: z.object({
    query: z.string().min(1).describe('描述你想召回哪条记忆的搜索语句'),
    kinds: z.array(memoryKindSchema).optional().describe('用于限制范围的可选记忆类型'),
    limit: z.number().int().positive().max(20).optional().describe('返回结果的最大数量'),
    workspaceRoot: z
      .string()
      .optional()
      .describe('可选项目工作区根目录；用于只召回该项目范围内的 project/task/session 记忆'),
    taskKey: z.string().optional().describe('可选任务键；用于只召回同一任务主题的记忆'),
    createdAfter: z
      .string()
      .optional()
      .describe(
        '可选的时间下限，ISO 8601 日期字符串（如 "2025-01-01"）；只返回在此时间之后创建的记忆'
      ),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ query, kinds, limit, createdAfter, workspaceRoot, taskKey }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // createdAfter 用毫秒时间戳传给 memory 层；非法日期视为未设置过滤。
    const createdAfterMs = createdAfter ? new Date(createdAfter).getTime() : undefined
    const scope = resolveSearchMemoryScope({ kinds, workspaceRoot, taskKey }, ctx)
    const results = await ctx.memory.searchMemories(query, {
      kinds,
      limit,
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
      createdAfter: Number.isNaN(createdAfterMs) ? undefined : createdAfterMs,
    })
    return {
      count: results.length,
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      results,
    }
  },
}

const getMemory: VelaTool<{ id: string }> = {
  description: toolDescription({
    categoryId: 'memory',
    description:
      '按精确 id 获取单条记忆。' +
      '当 search_memories 返回候选后，如果你需要完整记录，就使用这个工具。',
  }),
  schema: z.object({
    id: z.string().min(1).describe('精确的记忆 id'),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ id }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 精确读取用于补全 search_memories 返回的候选详情。
    const memory = await ctx.memory.getMemory(id)
    if (memory.archived) {
      throw new Error('该记忆已归档，模型不可见；如需恢复或真删除，请让用户在记忆管理页面处理。')
    }
    return { memory }
  },
}

const archiveMemory: VelaTool<ArchiveMemoryInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description:
      '把一条记忆归档，作为模型侧的“删除”语义。' +
      '这是软删除：归档后默认不可见，不参与搜索、召回、画像或自动上下文。' +
      '不要把归档描述成真删除；真正删除只能由用户在记忆管理页面手动执行。',
  }),
  schema: z.object({
    id: z.string().min(1).describe('要归档的记忆 id。'),
    reason: z.string().max(500).optional().describe('可选归档原因，仅用于本次工具结果说明。'),
  }),
  permissions: ['memory:write'],
  capabilities: MemoryWriteCapability,
  isConcurrencySafe: () => false,
  execute: async ({ id, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memory = await ctx.memory.setMemoryArchived(id, true)
    return {
      archived: true,
      softDelete: true,
      reason: toNullable(reason),
      message:
        '记忆已归档。归档是软删除：该记忆默认不可见，也不会参与搜索、召回、画像或自动上下文；真正删除需要用户在记忆管理页面手动执行。',
      memory,
    }
  },
}

/** memory 类别公开工具集合。 */
export const memoryTools = {
  save_memory: saveMemory,
  search_memories: searchMemories,
  get_memory: getMemory,
  archive_memory: archiveMemory,
}
