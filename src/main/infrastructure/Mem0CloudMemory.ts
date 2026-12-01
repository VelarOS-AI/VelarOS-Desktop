// Mem0 Cloud 适配固定记忆范围；只提交一次，异步事件仅查询原请求。
import type {
  MemoryInput,
  MemoryPage,
  MemoryPageRequest,
  MemoryRecord,
  MemoryReference,
  MemoryWriteReceipt,
} from '@velaros/ipc'
import { z } from 'zod'

import { isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  assertMemoryReference,
  MemoryInputSchema,
  memoryNamespace,
  MemoryPageSchema,
  MemoryQuerySchema,
  memorySource,
} from '../domain/rules/MemoryEntryRules'
import type { MemoryAdapter, MemoryOwner, MemoryWriteOptions } from '../domain/types/MemoryTypes'

import type { HttpClientApi, JsonRequestOptions } from './HttpClient'

type Mem0Record = z.infer<typeof Mem0RecordSchema>
type Mem0Submission = z.infer<typeof Mem0SubmissionSchema>

const Mem0BaseUrl = 'https://api.mem0.ai'
const Mem0TimeoutMs = 15_000
const RetainedEventLimit = 128
const RecallLimit = 20

const Mem0RecordSchema = z.object({
  id: z.uuid(),
  memory: z.string(),
  app_id: z.string().nullish(),
  categories: z.array(z.string()).nullish(),
  metadata: z
    .object({
      velaros_type: z.enum(['user', 'feedback', 'work', 'reference']).optional(),
      velaros_title: z.string().optional(),
      velaros_description: z.string().optional(),
      velaros_tags: z.array(z.string()).optional(),
    })
    .nullish(),
  created_at: z.string().nullish(),
  updated_at: z.string().nullish(),
  score: z.number().optional(),
})

const Mem0RecordsSchema = z.object({ results: z.array(Mem0RecordSchema) })
const Mem0PageSchema = Mem0RecordsSchema.extend({
  count: z.number().int().nonnegative(),
  next: z.string().nullable(),
})
const Mem0StatusSchema = z.enum(['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED'])
const Mem0SubmissionSchema = z.object({
  event_id: z.uuid(),
  status: Mem0StatusSchema,
  results: z.array(z.object({ id: z.uuid() })).optional(),
})
const Mem0EventSchema = z.object({
  id: z.uuid(),
  status: Mem0StatusSchema,
  payload: z.object({ app_id: z.string().optional() }).optional(),
  results: z.array(z.object({ id: z.uuid() })).nullish(),
})
const Mem0DeletionSchema = z.object({ message: z.string().min(1) })

export class Mem0CloudMemory implements MemoryAdapter {
  public readonly provider = 'mem0'
  public readonly source: string
  private readonly namespace: string
  private readonly apiKey: string
  private readonly http: HttpClientApi
  /** 有界、非持久的归属记录，不保存重试任务或请求正文。 */
  private readonly events = new Set<string>()

  public constructor(options: { apiKey: string; owner: MemoryOwner; http: HttpClientApi }) {
    this.apiKey = options.apiKey.trim()
    this.http = options.http
    this.namespace = memoryNamespace(options.owner)
    this.source = memorySource(this.provider, this.namespace, this.apiKey)
  }

  public async recall(query: string, signal?: AbortSignal): Promise<readonly MemoryRecord[]> {
    const response = await this.request('/v3/memories/search/', {
      method: 'POST',
      body: {
        query: MemoryQuerySchema.parse(query),
        filters: { app_id: this.namespace },
        top_k: RecallLimit,
      },
      signal,
    })
    return parseResponse(Mem0RecordsSchema, response)
      .results.slice(0, RecallLimit)
      .map((entry) => this.record(entry))
  }

  public async list(request: MemoryPageRequest = {}, signal?: AbortSignal): Promise<MemoryPage> {
    const { page, pageSize } = MemoryPageSchema.parse(request)
    const response = await this.request(`/v3/memories/?page=${page}&page_size=${pageSize}`, {
      method: 'POST',
      body: { filters: { app_id: this.namespace } },
      signal,
    })
    const result = parseResponse(Mem0PageSchema, response)
    return {
      records: result.results.slice(0, pageSize).map((entry) => this.record(entry)),
      total: result.count,
      // 不跟随服务端返回的 URL，防止把凭据发送到其他来源。
      nextPage: result.next ? page + 1 : null,
    }
  }

  public async remember(
    input: MemoryInput,
    signal?: AbortSignal,
    options?: MemoryWriteOptions
  ): Promise<MemoryWriteReceipt> {
    const entry = MemoryInputSchema.parse(input)
    if (options?.reference) return this.update(options.reference, entry.content, signal)
    const result = parseResponse(
      Mem0SubmissionSchema,
      await this.request('/v3/memories/add/', {
        method: 'POST',
        body: {
          app_id: this.namespace,
          user_id: this.namespace,
          agent_id: this.namespace,
          messages: [{ role: 'user', content: entry.content }],
          infer: false,
          metadata: {
            velaros_type: entry.type,
            velaros_title: entry.title,
            velaros_description: entry.description,
            velaros_tags: entry.tags,
            origin: entry.origin,
          },
        },
        signal,
      })
    )
    this.events.add(result.event_id)
    if (this.events.size > RetainedEventLimit)
      this.events.delete(this.events.values().next().value!)
    return this.receipt(result)
  }

  public async remove(
    reference: MemoryReference,
    signal?: AbortSignal
  ): Promise<MemoryWriteReceipt> {
    const { id } = assertMemoryReference(reference, this.source)
    const memoryId = z.uuid().parse(id)
    const path = await this.ownedMemoryPath(memoryId, signal)
    signal?.throwIfAborted()
    parseResponse(
      Mem0DeletionSchema,
      await this.request(`${path}?delete_linked=false`, { method: 'DELETE', signal })
    )
    return {
      provider: this.provider,
      source: this.source,
      status: 'completed',
      references: [{ source: this.source, id: memoryId }],
      removed: true,
    }
  }

  private async update(
    reference: MemoryReference,
    text: string,
    signal?: AbortSignal
  ): Promise<MemoryWriteReceipt> {
    const id = z.uuid().parse(assertMemoryReference(reference, this.source).id)
    const path = await this.ownedMemoryPath(id, signal)
    const updated = parseResponse(
      Mem0RecordSchema,
      await this.request(path, { method: 'PUT', body: { text }, signal })
    )
    if (updated.id !== id || updated.app_id !== this.namespace || updated.memory !== text)
      throw new AppError('PROTOCOL', 'Mem0 memory update was not confirmed.')
    return {
      provider: this.provider,
      source: this.source,
      status: 'completed',
      references: [reference],
    }
  }

  private async ownedMemoryPath(id: string, signal?: AbortSignal): Promise<string> {
    const path = `/v1/memories/${id}/`
    const entry = parseResponse(Mem0RecordSchema, await this.request(path, { signal }))
    if (entry.id !== id || entry.app_id !== this.namespace)
      throw new AppError('FORBIDDEN', 'Mem0 memory does not belong to the bound scope')
    return path
  }

  public async status(event: MemoryReference, signal?: AbortSignal): Promise<MemoryWriteReceipt> {
    const { id } = assertMemoryReference(event, this.source)
    if (!this.events.has(id))
      throw new AppError('FORBIDDEN', 'Mem0 event was not submitted by this memory binding')
    const result = parseResponse(
      Mem0EventSchema,
      await this.request(`/v1/event/${z.uuid().parse(id)}/`, { signal })
    )
    const namespace = result.payload?.app_id
    if (result.id !== id || (isPresent(namespace) && namespace !== this.namespace))
      throw new AppError('FORBIDDEN', 'Mem0 event does not belong to the bound request')
    return this.receipt({
      event_id: id,
      status: result.status,
      ...(result.results ? { results: result.results } : {}),
    })
  }

  private receipt(result: Mem0Submission): MemoryWriteReceipt {
    const references = (result.results ?? []).map(({ id }) => ({ source: this.source, id }))
    const statuses = {
      PENDING: 'accepted',
      RUNNING: 'processing',
      FAILED: 'failed',
      SUCCEEDED: !references.length ? 'unknown' : 'completed',
    } as const
    return {
      provider: this.provider,
      source: this.source,
      status: statuses[result.status],
      references,
      event: { source: this.source, id: result.event_id },
    }
  }

  private record(entry: Mem0Record): MemoryRecord {
    if (isPresent(entry.app_id) && entry.app_id !== this.namespace)
      throw new AppError('FORBIDDEN', 'Mem0 returned memory from another scope')
    return {
      reference: { source: this.source, id: entry.id },
      type: entry.metadata?.velaros_type ?? 'work',
      title: entry.metadata?.velaros_title ?? entry.memory.split(/\r?\n/, 1)[0]!.slice(0, 100),
      description: entry.metadata?.velaros_description ?? '',
      tags: entry.metadata?.velaros_tags ?? entry.categories ?? [],
      content: entry.memory,
      updatedAt: entry.updated_at ?? entry.created_at ?? null,
      ...(isPresent(entry.score) ? { score: entry.score } : {}),
    }
  }

  private request(
    path: string,
    options: Omit<JsonRequestOptions, 'url' | 'headers'>
  ): Promise<unknown> {
    if (!this.apiKey) throw new AppError('UNAVAILABLE', 'Mem0 API key is not configured')
    options.signal?.throwIfAborted()
    return this.http.requestJson<unknown>({
      ...options,
      url: `${Mem0BaseUrl}${path}`,
      headers: { Authorization: `Token ${this.apiKey}`, Accept: 'application/json' },
      timeoutMs: Mem0TimeoutMs,
    })
  }
}

function parseResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new AppError('PROTOCOL', 'Mem0 returned an invalid memory response')
  return result.data
}
