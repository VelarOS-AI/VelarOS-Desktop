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
import type { MemoryScopeApi } from '@velaros-ai/velaros/memory'

import type {
  MemoryAdapter,
  MemoryBinding,
  MemoryOwner,
  MemoryWriteOptions,
} from '../../domain/types/MemoryTypes'
import type { HttpClientApi } from '../../infrastructure/HttpClient'
import { Mem0CloudMemory } from '../../infrastructure/Mem0CloudMemory'
import { LocalMemory } from '../../infrastructure/storage/LocalMemory'
import { featureRequestSignal } from '../runtime/BuiltinFeatureAccess'

interface MemoryBindingOptions {
  readonly activation?: AbortSignal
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
    operation: (
      signal?: AbortSignal
    ) => Promise<Omit<MemoryReadResult, 'provider' | 'source' | 'status'>>,
    signal?: AbortSignal
  ): Promise<MemoryReadResult> {
    if (options.activation) signal = featureRequestSignal(options.activation, signal)
    signal?.throwIfAborted()
    try {
      const result = await operation(signal)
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
    operation: (signal?: AbortSignal) => Promise<MemoryWriteReceipt>,
    signal?: AbortSignal,
    event?: MemoryReference
  ): Promise<MemoryWriteReceipt> {
    if (options.activation) signal = featureRequestSignal(options.activation, signal)
    signal?.throwIfAborted()
    try {
      const result = await operation(signal)
      signal?.throwIfAborted()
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
    automatic:
      adapter instanceof LocalMemory
        ? activeMemoryScope(adapter.automatic, options.activation)
        : undefined,
    provider: adapter.provider,
    source: adapter.source,
    recall: (query: string, signal?: AbortSignal) =>
      read(async (active) => ({ records: await adapter.recall(query, active) }), signal),
    list: (request?: MemoryPageRequest, signal?: AbortSignal) =>
      read((active) => adapter.list(request, active), signal),
    remember: (input: MemoryInput, signal?: AbortSignal, request?: MemoryWriteOptions) =>
      write((active) => adapter.remember(input, active, request), signal),
    remove: (reference: MemoryReference, signal?: AbortSignal) =>
      write((active) => adapter.remove(reference, active), signal),
    ...(status
      ? {
          status: (event: MemoryReference, signal?: AbortSignal) =>
            write((active) => status(event, active), signal, event),
        }
      : {}),
  } satisfies MemoryBinding)
}

/** 执行端还会直接调用本机作用域来预取、显式写入及自动整理，共用管理入口的撤销边界。 */
export function activeMemoryScope(scope: MemoryScopeApi, activation?: AbortSignal): MemoryScopeApi {
  if (!activation) return scope
  const active = (signal?: AbortSignal): AbortSignal => {
    const current = featureRequestSignal(activation, signal)
    current.throwIfAborted()
    return current
  }
  return {
    automation: scope.automation,
    list: async (signal) => scope.list(active(signal)),
    listCurrent: async (signal) => scope.listCurrent(active(signal)),
    save: async (input, signal) => scope.save(input, active(signal)),
    remove: async (input, signal) => scope.remove(input, active(signal)),
    reclaim: async (signal) => scope.reclaim(active(signal)),
    readConvention: async (id, signal) => scope.readConvention(id, active(signal)),
    conventionState: async (id, signal) => scope.conventionState(id, active(signal)),
    reserveSuggestion: async (key, candidate, signal) =>
      scope.reserveSuggestion(key, candidate, active(signal)),
    withdrawSuggestion: async (key, id, source, value, issuedAt, signal) =>
      scope.withdrawSuggestion(key, id, source, value, issuedAt, active(signal)),
    acceptSuggestion: async (input, reservation, signal) =>
      scope.acceptSuggestion(input, reservation, active(signal)),
    // 已预留的写入必须能按原回执收尾，即使关停已撤销了新的读写权限。
    settleSuggestion: (reservation, status) => scope.settleSuggestion(reservation, status),
  }
}

function memoryFailure(error: unknown): AppError {
  return error instanceof z.ZodError
    ? new AppError('VALIDATION', 'Invalid long-term memory input')
    : AppError.from(error, 'UNKNOWN')
}
