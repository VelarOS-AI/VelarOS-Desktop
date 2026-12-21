// 每次执行固定一个长期记忆绑定；失败只跳过，不切换提供方或安排补写。
import type {
  MemoryInput,
  MemoryPageRequest,
  MemoryReadResult,
  MemoryReference,
  MemoryWriteReceipt,
} from '@velaros/ipc'
import { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type {
  MemoryAdapter,
  MemoryBinding,
  MemoryOwner,
  MemoryWriteOptions,
} from '../../domain/types/MemoryTypes'
import type { HttpClientApi } from '../../infrastructure/HttpClient'
import { Mem0CloudMemory } from '../../infrastructure/Mem0CloudMemory'
import { LocalMemory } from '../../infrastructure/storage/LocalMemory'

interface MemoryBindingOptions {
  readonly owner: MemoryOwner
  readonly provider:
    | { readonly id: 'local'; readonly root: string }
    | { readonly id: 'mem0'; readonly apiKey: string; readonly http: HttpClientApi }
}

const log = Log.tag('Memory')

export function createMemoryBinding(options: MemoryBindingOptions): MemoryBinding {
  const adapter: MemoryAdapter =
    options.provider.id === 'local'
      ? new LocalMemory({ root: options.provider.root, owner: options.owner })
      : new Mem0CloudMemory({
          apiKey: options.provider.apiKey,
          http: options.provider.http,
          owner: options.owner,
        })

  async function read(
    operation: () => Promise<Omit<MemoryReadResult, 'provider' | 'source' | 'status'>>,
    signal?: AbortSignal
  ): Promise<MemoryReadResult> {
    signal?.throwIfAborted()
    try {
      const result = await operation()
      signal?.throwIfAborted()
      return { provider: adapter.provider, source: adapter.source, status: 'completed', ...result }
    } catch (error) {
      signal?.throwIfAborted()
      const failure = memoryFailure(error)
      log.warn('长期记忆读取失败，跳过本次读取', { provider: adapter.provider, code: failure.code })
      return {
        provider: adapter.provider,
        source: adapter.source,
        status: 'skipped',
        records: [],
        failureCode: failure.code,
      }
    }
  }

  async function write(
    operation: () => Promise<MemoryWriteReceipt>,
    signal?: AbortSignal,
    event?: MemoryReference
  ): Promise<MemoryWriteReceipt> {
    signal?.throwIfAborted()
    try {
      const result = await operation()
      return result
    } catch (error) {
      signal?.throwIfAborted()
      const failure = memoryFailure(error)
      log.warn('长期记忆操作失败，不重试或切换提供方', {
        provider: adapter.provider,
        code: failure.code,
      })
      return {
        provider: adapter.provider,
        source: adapter.source,
        status:
          !event &&
          ['VALIDATION', 'FORBIDDEN', 'AUTH', 'UNAVAILABLE', 'NOT_FOUND', 'CONFLICT'].includes(
            failure.code
          )
            ? 'not-saved'
            : 'unknown',
        references: [],
        failureCode: failure.code,
        ...(event?.source === adapter.source ? { event } : {}),
      }
    }
  }

  const status = adapter.status?.bind(adapter)
  return Object.freeze({
    automatic: adapter instanceof LocalMemory ? adapter.automatic : undefined,
    provider: adapter.provider,
    source: adapter.source,
    recall: (query: string, signal?: AbortSignal) =>
      read(async () => ({ records: await adapter.recall(query, signal) }), signal),
    list: (request?: MemoryPageRequest, signal?: AbortSignal) =>
      read(() => adapter.list(request, signal), signal),
    remember: (input: MemoryInput, signal?: AbortSignal, request?: MemoryWriteOptions) =>
      write(() => adapter.remember(input, signal, request), signal),
    remove: (reference: MemoryReference, signal?: AbortSignal) =>
      write(() => adapter.remove(reference, signal), signal),
    ...(status
      ? {
          status: (event: MemoryReference, signal?: AbortSignal) =>
            write(() => status(event, signal), signal, event),
        }
      : {}),
  } satisfies MemoryBinding)
}

function memoryFailure(error: unknown): AppError {
  return error instanceof z.ZodError
    ? new AppError('VALIDATION', 'Invalid long-term memory input')
    : AppError.from(error, 'UNKNOWN')
}
