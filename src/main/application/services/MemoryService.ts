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
import { type BuiltinFeatureAccess, featureRequestSignal } from '../runtime/BuiltinFeatureAccess'

import type { ProductAnalyticsMetricsApi } from '../state/ProductAnalyticsMetrics'
import { createMemoryBinding } from './MemoryBinding'
import type { PeopleServiceApi } from './PeopleService'

export interface MemoryServiceApi {
  forRun(): MemoryResolver | undefined
  verifyApiKey(apiKey: string): Promise<void>
  listEntries(request: MemoryListRequest): Promise<MemoryReadResult>
  removeEntry(request: MemoryRemoveRequest): Promise<MemoryWriteReceipt>
}

interface MemoryServiceOptions {
  readonly analytics?: ProductAnalyticsMetricsApi
  featureAccess?: Pick<BuiltinFeatureAccess, 'signal'>
  root: string
  settings(): SystemMemoryConfig
  people: Pick<PeopleServiceApi, 'get'>
  http: HttpClientApi
}

const log = Log.tag('MemoryService')

export class MemoryService implements MemoryServiceApi {
  public constructor(private readonly options: MemoryServiceOptions) {}

  public forRun(): MemoryResolver | undefined {
    const access = this.ownerAccess()
    if (access.user?.aborted) return undefined
    const settings = this.snapshot()
    return async (personId) => {
      const activation = personId === null ? access.user : access.person
      if (activation?.aborted) return undefined
      try {
        return await this.bind(personId, settings, activation)
      } catch (error) {
        if (activation?.aborted) return undefined
        if (personId !== null) throw error
        const failure = AppError.from(error, 'IO')
        log.warn('本机用户记忆绑定失败，跳过本轮记忆', { code: failure.code })
        return undefined
      }
    }
  }

  public async listEntries(request: MemoryListRequest): Promise<MemoryReadResult> {
    const binding = await this.managementBinding(request.personId)
    return binding.list({ page: request.page, pageSize: request.pageSize })
  }

  public async verifyApiKey(apiKey: string): Promise<void> {
    const activation = this.options.featureAccess?.signal('memory')
    activation?.throwIfAborted()
    const adapter = new Mem0CloudMemory({
      apiKey,
      http: this.options.http,
      owner: { kind: 'user', id: memoryProfileId(this.options.root) },
    })
    try {
      await adapter.list({ pageSize: 1 }, activation)
      activation?.throwIfAborted()
    } catch (error) {
      activation?.throwIfAborted()
      // 跨进程回执和日志只携带错误码，避免暴露密钥或供应方响应。
      const code = AppError.from(error).code
      throw userFacingError(code, 'Mem0 API key verification failed', {
        key: 'people.memorySettings.keyVerificationFailed',
      })
    }
  }

  public async removeEntry(request: MemoryRemoveRequest): Promise<MemoryWriteReceipt> {
    const binding = await this.managementBinding(request.personId)
    const { personId: _personId, ...reference } = request
    return binding.remove(reference)
  }

  private snapshot(): SystemMemoryConfig {
    const settings = this.options.settings()
    return { ...settings, mem0: { ...settings.mem0 } }
  }

  /** 成员库同时受人才库和记忆启用周期约束。用户库可独立工作。 */
  private ownerAccess(): { user?: AbortSignal; person?: AbortSignal } {
    const access = this.options.featureAccess
    if (!access) return {}
    const user = access.signal('memory')
    return { user, person: featureRequestSignal(user, access.signal('people')) }
  }

  private managementBinding(personId: Nullable<string>): Promise<MemoryBinding> {
    const access = this.ownerAccess()
    const activation = personId === null ? access.user : access.person
    activation?.throwIfAborted()
    return this.bind(personId, this.snapshot(), activation)
  }

  private async bind(
    personId: Nullable<string>,
    settings: SystemMemoryConfig,
    activation?: AbortSignal
  ): Promise<MemoryBinding> {
    const owner: MemoryOwner =
      personId === null
        ? { kind: 'user', id: memoryProfileId(this.options.root) }
        : { kind: 'person', id: (await this.options.people.get(personId)).id }
    activation?.throwIfAborted()
    const provider = owner.kind === 'user' ? settings.userProvider : settings.provider
    return createMemoryBinding({
      analytics: this.options.analytics,
      activation,
      owner,
      provider:
        provider === 'local'
          ? { id: 'local', root: this.options.root }
          : { id: 'mem0', apiKey: settings.mem0.apiKey, http: this.options.http },
    })
  }
}
