/** 供应商目录的共享状态：按凭证隔离请求，广播结果并丢弃失效配置的迟到响应。 */
import { AppError, isEmpty } from '@velaros-ai/velaros/core'
import type { Result } from '@velaros-ai/velaros/core/result'
import type {
  ChatProviderId,
  ListProviderModelsRequest,
  ProviderModelCatalog,
} from '@velaros-ai/velaros/model/contracts'

import { getDesktopAvailableProviderModels } from '@shared/DesktopModelCatalog'

import { getProviderValidationSignature } from './providerValidation.utils'

interface ProviderModelCatalogStorePorts {
  load(request: ListProviderModelsRequest): Promise<Result<ProviderModelCatalog>>
  validationRevision(signature: string): number
  validationStatus(signature: string): LooseOptional<'valid' | 'invalid' | 'checking'>
  rememberValidation(
    signature: string,
    status: 'valid' | 'invalid',
    message: Nullable<string>
  ): void
}

interface CatalogEntry {
  catalog: Nullable<ProviderModelCatalog>
  pending: boolean
  loaded: boolean
  validationRevision: number
}

function requestKey(request: ListProviderModelsRequest): string {
  // 私有内存键不使用弱 hash，保证不同凭证、地址及适配器不会串用结果。
  return JSON.stringify([
    validationSignature(request),
    request.adapter,
    request.purpose,
    request.defaultModel,
  ])
}

function validationSignature(request: ListProviderModelsRequest): string {
  return getProviderValidationSignature(request.provider, request.apiKey, request.baseURL)
}

interface ProviderModelCatalogStore {
  getRevision(): number
  subscribe(listener: () => void): () => void
  update(owner: symbol, requests: readonly ListProviderModelsRequest[]): void
  remove(owner: symbol): void
  refresh(owner: symbol): void
  read(requests: readonly ListProviderModelsRequest[]): {
    catalogs: Partial<Record<ChatProviderId, ProviderModelCatalog>>
    pendingProviders: ChatProviderId[]
  }
}

export function createProviderModelCatalogStore(
  ports: ProviderModelCatalogStorePorts
): ProviderModelCatalogStore {
  let revision = 0
  const entries = new Map<string, CatalogEntry>()
  const owners = new Map<symbol, readonly ListProviderModelsRequest[]>()
  const listeners = new Set<() => void>()
  const publish = (): void => {
    revision += 1
    for (const listener of listeners) listener()
  }
  const load = (request: ListProviderModelsRequest, refresh = false): void => {
    const key = requestKey(request)
    const signature = validationSignature(request)
    const validationRevision = ports.validationRevision(signature)
    const status = ports.validationStatus(signature)
    // 校验与目录共享本窗口代次，检查中或已确认无效时不复活旧目录。
    if (status === 'checking' || (!refresh && status === 'invalid' && validationRevision > 0))
      return
    let entry = entries.get(key)
    if (!entry || entry.validationRevision !== validationRevision) {
      entry = { catalog: null, pending: false, loaded: false, validationRevision }
      entries.set(key, entry)
    }
    if (
      entry.pending ||
      (!refresh && entry.loaded && entry.validationRevision === validationRevision)
    )
      return

    const current = entry
    current.pending = true
    publish()
    const settle = (catalog: Nullable<ProviderModelCatalog>, message: Nullable<string>): void => {
      if (entries.get(key) !== current) return
      current.pending = false
      // 更新校验或撤销配置后，旧响应既不能恢复菜单，也不能改写设置中的状态。
      if (ports.validationRevision(signature) !== validationRevision) {
        publish()
        return
      }
      current.catalog = catalog
      current.loaded = true
      ports.rememberValidation(signature, catalog ? 'valid' : 'invalid', message)
      current.validationRevision = ports.validationRevision(signature)
      publish()
    }
    void Promise.resolve()
      .then(() => ports.load(request))
      .then((result) => {
        const catalog = result.ok ? result.data : null
        const models = catalog ? getDesktopAvailableProviderModels(catalog) : []
        const available = catalog?.provider === request.provider && !isEmpty(models)
        settle(
          available ? { ...catalog, models } : null,
          result.ok
            ? catalog?.error || (available ? null : 'No usable remote models are available.')
            : result.error.message
        )
      })
      .catch((error) => settle(null, AppError.getMessage(error)))
  }
  const prune = (): void => {
    const wanted = new Set([...owners.values()].flatMap((requests) => requests.map(requestKey)))
    let changed = false
    for (const key of entries.keys()) {
      if (wanted.has(key)) continue
      entries.delete(key)
      changed = true
    }
    if (changed) publish()
  }
  return {
    getRevision: () => revision,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    update: (owner, requests) => {
      owners.set(owner, requests)
      prune()
      requests.forEach((request) => load(request))
    },
    remove: (owner) => {
      owners.delete(owner)
      prune()
    },
    refresh: (owner) => {
      owners.get(owner)?.forEach((request) => load(request, true))
    },
    read: (requests) => {
      const catalogs: Partial<Record<ChatProviderId, ProviderModelCatalog>> = {}
      const pendingProviders: ChatProviderId[] = []
      for (const request of requests) {
        const entry = entries.get(requestKey(request))
        const signature = validationSignature(request)
        if (
          ports.validationStatus(signature) === 'invalid' &&
          ports.validationRevision(signature) > 0
        )
          continue
        if (!entry || entry.pending) pendingProviders.push(request.provider)
        if (entry?.catalog && entry.validationRevision === ports.validationRevision(signature))
          catalogs[request.provider] = entry.catalog
      }
      return { catalogs, pendingProviders }
    },
  }
}
