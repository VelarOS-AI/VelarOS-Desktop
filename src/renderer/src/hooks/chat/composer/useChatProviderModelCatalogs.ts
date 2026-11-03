/** 所有已配置服务共用远端目录；设置、校验及窗口恢复都会驱动已挂载工作区刷新。 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ChatConfig } from '@velaros/ipc'

import { isBlank } from '@velaros-ai/velaros/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ListProviderModelsRequest,
  ProviderModelCatalog,
} from '@velaros-ai/velaros/model/contracts'

import {
  listDesktopModelProviderPresets,
  resolveDesktopProviderRuntimeConfig,
} from '@shared/DesktopModelCatalog'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { rendererIpc } from '@/ipc'
import { createProviderModelCatalogStore } from '@/utils/model/providerModelCatalog.store'
import {
  getCachedProviderValidation,
  getProviderValidationRevision,
  getProviderValidationSignatureRevision,
  rememberProviderValidation,
  subscribeProviderValidation,
} from '@/utils/model/providerValidation.utils'

const CatalogRefreshIntervalMs = 60_000
const catalogs = createProviderModelCatalogStore({
  load: (request) => rendererIpc.settings.listProviderModels(request),
  validationRevision: getProviderValidationSignatureRevision,
  validationStatus: (signature) => getCachedProviderValidation(signature)?.status,
  rememberValidation: rememberProviderValidation,
})

function buildDesktopProviderCatalogRequests(
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): ListProviderModelsRequest[] {
  return listDesktopModelProviderPresets(providerRuntimeConfigs).flatMap((preset) => {
    if (preset.managedByCloud) return []
    const runtime = resolveDesktopProviderRuntimeConfig(preset.id, config, providerRuntimeConfigs)
    const apiKey = (runtime.apiKey || preset.defaultApiKey || '').trim()
    const baseURL = (runtime.baseURL || preset.defaultBaseURL).trim()
    if (!runtime.enabled || (!preset.apiKeyOptional && isBlank(apiKey)) || isBlank(baseURL))
      return []
    return [
      {
        provider: preset.id,
        apiKey,
        baseURL,
        defaultModel: runtime.defaultModel,
        purpose: 'chat' as const,
        adapter: runtime.adapter,
      },
    ]
  })
}

export function useChatProviderModelCatalogs({
  config,
  providerRuntimeConfigs,
}: {
  config: ChatConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
}): {
  catalogs: Partial<Record<ChatProviderId, ProviderModelCatalog>>
  pendingProviders: ChatProviderId[]
} {
  const [owner] = useState(() => Symbol('chat-provider-catalogs'))
  const timers = useTimerScope('chat-provider-catalogs')
  const revision = useSyncExternalStore(
    catalogs.subscribe,
    catalogs.getRevision,
    catalogs.getRevision
  )
  const validationRevision = useSyncExternalStore(
    subscribeProviderValidation,
    getProviderValidationRevision,
    getProviderValidationRevision
  )
  const requests = useMemo(
    () => buildDesktopProviderCatalogRequests(config, providerRuntimeConfigs),
    [config, providerRuntimeConfigs]
  )
  useEffect(() => {
    catalogs.update(owner, requests)
  }, [owner, requests, revision, validationRevision])
  useEffect(() => {
    const refresh = (): void => {
      if (!document.hidden) catalogs.refresh(owner)
    }
    const lease = timers.every(CatalogRefreshIntervalMs, refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      lease.cancel()
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      catalogs.remove(owner)
    }
  }, [owner, timers])
  return useMemo(() => catalogs.read(requests), [requests, revision, validationRevision])
}
