// 为执行和管理请求绑定本机用户或成员记忆及其提供方。
import type {
  MemoryListRequest,
  MemoryReadResult,
  MemoryRemoveRequest,
  MemoryWriteReceipt,
  SystemMemoryConfig,
} from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import type { MemoryBinding, MemoryOwner, MemoryResolver } from '../../domain/types/MemoryTypes'
import type { HttpClientApi } from '../../infrastructure/HttpClient'
import { Mem0CloudMemory } from '../../infrastructure/Mem0CloudMemory'
import { memoryProfileId } from '../../infrastructure/storage/MemoryProfile'

import { createMemoryBinding } from './MemoryBinding'
import type { PeopleServiceApi } from './PeopleService'

export interface MemoryServiceApi {
  forRun(): MemoryResolver | undefined
  verifyApiKey(apiKey: string): Promise<void>
  listEntries(request: MemoryListRequest): Promise<MemoryReadResult>
  removeEntry(request: MemoryRemoveRequest): Promise<MemoryWriteReceipt>
}

interface MemoryServiceOptions {
  root: string
  settings(): SystemMemoryConfig
  people: Pick<PeopleServiceApi, 'get'>
  http: HttpClientApi
}

const log = Log.tag('MemoryService')

export class MemoryService implements MemoryServiceApi {
  public constructor(private readonly options: MemoryServiceOptions) {}

  public forRun(): MemoryResolver | undefined {
    const settings = this.snapshot()
    if (!settings.enabled) return undefined
    return async (personId) => {
      if (personId !== null) return this.bind(personId, settings)
      try {
        return await this.bind(null, settings)
      } catch (error) {
        const failure = AppError.from(error, 'IO')
        log.warn('本机用户记忆绑定失败，跳过本轮记忆', { code: failure.code })
        return undefined
      }
    }
  }

  public async listEntries(request: MemoryListRequest): Promise<MemoryReadResult> {
    const binding = await this.bind(request.personId, this.snapshot())
    return binding.list({ page: request.page, pageSize: request.pageSize })
  }

  public async verifyApiKey(apiKey: string): Promise<void> {
    const adapter = new Mem0CloudMemory({
      apiKey,
      http: this.options.http,
      owner: { kind: 'user', id: memoryProfileId(this.options.root) },
    })
    try {
      await adapter.list({ pageSize: 1 })
    } catch (error) {
      // 跨进程回执和日志只携带错误码，避免暴露密钥或供应方响应。
      const code = AppError.from(error).code
      throw userFacingError(code, 'Mem0 API key verification failed', {
        key: 'people.memorySettings.keyVerificationFailed',
      })
    }
  }

  public async removeEntry(request: MemoryRemoveRequest): Promise<MemoryWriteReceipt> {
    const binding = await this.bind(request.personId, this.snapshot())
    const { personId: _personId, ...reference } = request
    return binding.remove(reference)
  }

  private snapshot(): SystemMemoryConfig {
    const settings = this.options.settings()
    return { ...settings, mem0: { ...settings.mem0 } }
  }

  private async bind(
    personId: Nullable<string>,
    settings: SystemMemoryConfig
  ): Promise<MemoryBinding> {
    const owner: MemoryOwner =
      personId === null
        ? { kind: 'user', id: memoryProfileId(this.options.root) }
        : { kind: 'person', id: (await this.options.people.get(personId)).id }
    const provider = owner.kind === 'user' ? settings.userProvider : settings.provider
    return createMemoryBinding({
      owner,
      provider:
        provider === 'local'
          ? { id: 'local', root: this.options.root }
          : { id: 'mem0', apiKey: settings.mem0.apiKey, http: this.options.http },
    })
  }
}
