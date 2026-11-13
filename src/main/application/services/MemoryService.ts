// 人员记忆的产品装配：每次执行固定一个提供方，不提供故障转移或后台补写。
import type {
  PersonMemoryListRequest,
  PersonMemoryReadResult,
  PersonMemoryRemoveRequest,
  PersonMemoryWriteReceipt,
  SystemMemoryConfig,
} from '@velaros/ipc'

import type { PersonMemoryBinding } from '../../domain/types/PersonMemoryTypes'
import type { HttpClientApi } from '../../infrastructure/HttpClient'

import type { PeopleServiceApi } from './PeopleService'
import { createPersonMemoryBinding } from './PersonMemory'

export interface MemoryServiceApi {
  forRun(personId: string): Promise<PersonMemoryBinding | undefined>
  listEntries(request: PersonMemoryListRequest): Promise<PersonMemoryReadResult>
  removeEntry(request: PersonMemoryRemoveRequest): Promise<PersonMemoryWriteReceipt>
}

interface MemoryServiceOptions {
  root: string
  settings(): SystemMemoryConfig
  people: Pick<PeopleServiceApi, 'get'>
  http: HttpClientApi
}

export class MemoryService implements MemoryServiceApi {
  public constructor(private readonly options: MemoryServiceOptions) {}

  public forRun(personId: string): Promise<PersonMemoryBinding | undefined> {
    const settings = this.snapshot()
    return settings.enabled ? this.bind(personId, settings) : Promise.resolve(undefined)
  }

  public async listEntries(request: PersonMemoryListRequest): Promise<PersonMemoryReadResult> {
    const binding = await this.bind(request.personId, this.snapshot())
    return binding.list({ page: request.page, pageSize: request.pageSize })
  }

  public async removeEntry(request: PersonMemoryRemoveRequest): Promise<PersonMemoryWriteReceipt> {
    const binding = await this.bind(request.personId, this.snapshot())
    return binding.remove({ source: request.source, id: request.id })
  }

  private snapshot(): SystemMemoryConfig {
    const settings = this.options.settings()
    return { ...settings, mem0: { ...settings.mem0 } }
  }

  private async bind(personId: string, settings: SystemMemoryConfig): Promise<PersonMemoryBinding> {
    await this.options.people.get(personId)
    return createPersonMemoryBinding({
      owner: { personId },
      provider:
        settings.provider === 'local'
          ? { id: 'local', root: this.options.root }
          : { id: 'mem0', apiKey: settings.mem0.apiKey, http: this.options.http },
    })
  }
}
