// 本地长期记忆适配现有 Markdown 库，保留原子写与文件并发保护。
import { createHash, randomUUID } from 'node:crypto'

import type {
  MemoryInput,
  MemoryPage,
  MemoryPageRequest,
  MemoryRecord,
  MemoryReference,
  MemoryWriteReceipt,
} from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'
import { createMemoryStore, type MemoryScopeApi } from '@velaros-ai/velaros/memory'
import type { MemoryEntry } from '@velaros-ai/velaros/memory/contracts'

import {
  assertMemoryReference,
  MemoryInputSchema,
  memoryNamespace,
  MemoryPageSchema,
  MemoryQuerySchema,
  memorySource,
} from '../../domain/rules/MemoryEntryRules'
import type { MemoryAdapter, MemoryOwner, MemoryWriteOptions } from '../../domain/types/MemoryTypes'

const RecallLimit = 20
const TopicSegmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const GeneralWords = new Set([
  '之前',
  '以前',
  '历史',
  '用过',
  '那个',
  '这个',
  '什么',
  '怎么',
  '帮忙',
  '需要',
  'please',
  'before',
  'last',
  'with',
  'what',
  'which',
  'that',
  'this',
  'the',
])

export class LocalMemory implements MemoryAdapter {
  public readonly provider = 'local'
  public readonly source: string
  public readonly automatic: MemoryScopeApi

  public constructor(options: { root: string; owner: MemoryOwner }) {
    const namespace = memoryNamespace(options.owner)
    this.source = memorySource(this.provider, namespace, options.root)
    this.automatic = createMemoryStore({ root: options.root }).scope(namespace, options.owner.kind)
  }

  public async recall(query: string, signal?: AbortSignal): Promise<readonly MemoryRecord[]> {
    const text = normalizeSearchText(MemoryQuerySchema.parse(query))
    const topics = new Set(
      [...TopicSegmenter.segment(text)]
        .filter(
          ({ isWordLike, segment }) =>
            isWordLike && segment.length >= 2 && !GeneralWords.has(segment)
        )
        .map(({ segment }) => segment)
    )
    const entries = await this.automatic.list(signal)
    return entries
      .filter(({ validity }) => !validity || validity === 'active' || validity === 'manual')
      .map((entry) => ({ entry, score: recallScore(entry, text, topics) }))
      .filter(({ score }) => score > 0)
      .sort((left, right) => right.score - left.score)
      .slice(0, RecallLimit)
      .map(({ entry }) => this.record(entry))
  }

  public async list(request: MemoryPageRequest = {}, signal?: AbortSignal): Promise<MemoryPage> {
    const { page, pageSize } = MemoryPageSchema.parse(request)
    const entries = await this.automatic.listCurrent(signal)
    const start = (page - 1) * pageSize
    return {
      records: entries.slice(start, start + pageSize).map((entry) => this.record(entry)),
      total: entries.length,
      nextPage: start + pageSize < entries.length ? page + 1 : null,
    }
  }

  public async remember(
    input: MemoryInput,
    signal?: AbortSignal,
    options?: MemoryWriteOptions
  ): Promise<MemoryWriteReceipt> {
    const entry = MemoryInputSchema.parse(input)
    const reference = options?.reference && assertMemoryReference(options.reference, this.source)
    const id =
      reference?.id ??
      (options?.requestId
        ? createHash('sha256').update(options.requestId).digest('hex').slice(0, 32)
        : randomUUID())
    const current = options
      ? (await this.automatic.list(signal)).find((item) => item.id === id)
      : undefined
    if (reference && !current)
      throw new AppError('NOT_FOUND', 'The memory to update no longer exists.')
    if (!reference && current) return this.saved(id, current.revision)
    const result = await this.automatic.save(
      {
        id,
        type: current?.type ?? entry.type,
        title: entry.title ?? entry.content.split(/\r?\n/, 1)[0]!.slice(0, 100),
        description: entry.description || entry.content.replace(/\s+/gu, ' ').slice(0, 200),
        tags: current?.tags ?? entry.tags,
        content: entry.content,
        expectedRevision: reference?.revision ?? current?.revision ?? null,
      },
      signal
    )
    return this.saved(result.id, result.revision)
  }

  private saved(id: string, revision: string): MemoryWriteReceipt {
    return {
      provider: this.provider,
      source: this.source,
      status: 'completed',
      references: [{ source: this.source, id, revision }],
    }
  }

  public async remove(
    reference: MemoryReference,
    signal?: AbortSignal
  ): Promise<MemoryWriteReceipt> {
    const { id, revision } = assertMemoryReference(reference, this.source)
    const result = await this.automatic.remove({ id, expectedRevision: revision }, signal)
    return {
      provider: this.provider,
      source: this.source,
      status: 'completed',
      references: [reference],
      removed: result.removed,
    }
  }

  private record(entry: MemoryEntry): MemoryRecord {
    const { type, title, description, tags, content, updatedAt } = entry
    return {
      reference: { source: this.source, id: entry.id, revision: entry.revision },
      type,
      title,
      description,
      tags,
      content,
      updatedAt,
    }
  }
}

function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase()
}

function recallScore(entry: MemoryEntry, query: string, topics: ReadonlySet<string>): number {
  const heading = normalizeSearchText([entry.title, ...entry.tags].join('\n'))
  const details = normalizeSearchText([entry.description, entry.content].join('\n'))
  let score = heading.includes(query) || details.includes(query) ? topics.size * 2 + 1 : 0
  for (const topic of topics) score += heading.includes(topic) ? 2 : Number(details.includes(topic))
  return score
}
