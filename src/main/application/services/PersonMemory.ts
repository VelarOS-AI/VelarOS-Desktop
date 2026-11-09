// 每次执行固定一个人员记忆绑定；失败只跳过，不切换提供方或安排补写。
import type {
  PersonMemoryCaptureInput,
  PersonMemoryInput,
  PersonMemoryPageRequest,
  PersonMemoryReadResult,
  PersonMemoryReference,
  PersonMemoryWriteReceipt,
} from '@velaros/ipc'
import { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type {
  PersonMemoryAdapter,
  PersonMemoryBinding,
  PersonMemoryOwner,
} from '../../domain/types/PersonMemoryTypes'
import type { HttpClientApi } from '../../infrastructure/HttpClient'
import { Mem0CloudMemory } from '../../infrastructure/Mem0CloudMemory'
import { LocalPersonMemory } from '../../infrastructure/storage/LocalPersonMemory'

interface PersonMemoryBindingOptions {
  readonly owner: PersonMemoryOwner
  readonly assertCurrent: () => void
  readonly provider:
    | { readonly id: 'local'; readonly root: string }
    | { readonly id: 'mem0'; readonly apiKey: string; readonly http: HttpClientApi }
}

const log = Log.tag('PersonMemory')

export function createPersonMemoryBinding(
  options: PersonMemoryBindingOptions
): PersonMemoryBinding {
  const adapter: PersonMemoryAdapter =
    options.provider.id === 'local'
      ? new LocalPersonMemory({ root: options.provider.root, owner: options.owner })
      : new Mem0CloudMemory({
          apiKey: options.provider.apiKey,
          http: options.provider.http,
          owner: options.owner,
          assertCurrent: options.assertCurrent,
        })
  const assertCurrent = options.assertCurrent

  async function read(
    operation: () => Promise<Omit<PersonMemoryReadResult, 'provider' | 'source' | 'status'>>,
    signal?: AbortSignal
  ): Promise<PersonMemoryReadResult> {
    assertCurrent()
    signal?.throwIfAborted()
    try {
      const result = await operation()
      assertCurrent()
      signal?.throwIfAborted()
      return { provider: adapter.provider, source: adapter.source, status: 'completed', ...result }
    } catch (error) {
      assertCurrent()
      signal?.throwIfAborted()
      const failure = memoryFailure(error)
      log.warn('人员记忆读取失败，跳过本次读取', { provider: adapter.provider, code: failure.code })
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
    operation: () => Promise<PersonMemoryWriteReceipt>,
    signal?: AbortSignal,
    event?: PersonMemoryReference
  ): Promise<PersonMemoryWriteReceipt> {
    assertCurrent()
    signal?.throwIfAborted()
    try {
      const result = await operation()
      assertCurrent()
      return result
    } catch (error) {
      assertCurrent()
      signal?.throwIfAborted()
      const failure = memoryFailure(error)
      log.warn('人员记忆操作失败，不重试或切换提供方', {
        provider: adapter.provider,
        code: failure.code,
      })
      return {
        provider: adapter.provider,
        source: adapter.source,
        status:
          !event && ['VALIDATION', 'FORBIDDEN', 'AUTH', 'UNAVAILABLE'].includes(failure.code)
            ? 'not-saved'
            : 'unknown',
        references: [],
        failureCode: failure.code,
        ...(event?.source === adapter.source ? { event } : {}),
      }
    }
  }

  const capture = adapter.capture?.bind(adapter)
  const status = adapter.status?.bind(adapter)
  return Object.freeze({
    provider: adapter.provider,
    source: adapter.source,
    recall: (query: string, signal?: AbortSignal) =>
      read(async () => ({ records: await adapter.recall(query, signal) }), signal),
    list: (request?: PersonMemoryPageRequest, signal?: AbortSignal) =>
      read(() => adapter.list(request, signal), signal),
    remember: (input: PersonMemoryInput, signal?: AbortSignal) =>
      write(() => adapter.remember(input, signal), signal),
    remove: (reference: PersonMemoryReference, signal?: AbortSignal) =>
      write(() => adapter.remove(reference, signal), signal),
    ...(capture
      ? {
          capture: (input: PersonMemoryCaptureInput, signal?: AbortSignal) =>
            write(() => capture(input, signal), signal),
        }
      : {}),
    ...(status
      ? {
          status: (event: PersonMemoryReference, signal?: AbortSignal) =>
            write(() => status(event, signal), signal, event),
        }
      : {}),
  } satisfies PersonMemoryBinding)
}

function memoryFailure(error: unknown): AppError {
  return error instanceof z.ZodError
    ? new AppError('VALIDATION', 'Invalid person memory input')
    : AppError.from(error, 'UNKNOWN')
}
