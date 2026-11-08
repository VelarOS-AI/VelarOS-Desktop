import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ChatConfig } from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import { isFalse } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'
import { modelCatalog, OpenRouterFreeModelId } from '@velaros-ai/velaros/model/catalog'

import { listDesktopModelProviderPresets } from '@shared/DesktopModelCatalog'
import { userFacingError } from '@shared/UserFacingError'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

import { normalizeChatConfig, type UseChatConfigReturn } from './chatConfig.shared'
import { ChatConfigState } from './ChatConfigState'
import type { UseChatConfigStateOptions } from './chatConfigState.shared'

/** React 只订阅配置读写所有者，并按当前供应商目录投影选择与界面状态。 */
export function useChatConfigState({
  providerRuntimeConfigsReady,
  openRouter,
  providerRuntimeConfigs,
  setOpenRouterConfig,
  t,
}: UseChatConfigStateOptions): UseChatConfigReturn {
  const [state] = useState(
    () =>
      new ChatConfigState({
        load: async () => Result.unwrap(await rendererIpc.settings.getChatConfig()),
        save: async (config) => {
          Result.unwrap(await rendererIpc.settings.setChatConfig(config))
        },
      })
  )
  const snapshot = useSyncExternalStore(state.subscribe, state.getSnapshot, state.getSnapshot)
  const config = snapshot.config && normalizeChatConfig(snapshot.config, providerRuntimeConfigs)
  const providerAvailable =
    config &&
    listDesktopModelProviderPresets(providerRuntimeConfigs).some(
      (preset) =>
        preset.id === config.provider &&
        !isFalse(providerRuntimeConfigs.find((runtime) => runtime.provider === preset.id)?.enabled)
    )
  const error =
    snapshot.status === 'error'
      ? snapshot.error
      : config && providerRuntimeConfigsReady && !providerAvailable
        ? userFacingError('VALIDATION', `Unavailable model provider: ${config.provider}`, {
            key: 'errors.model.providerUnsupported',
          })
        : null
  const initialOpenRouterFreeDebugSyncAppliedRef = useRef(false)
  const replaceConfig = useMemoizedFn(async (nextConfig: ChatConfig): Promise<void> => {
    await state.replace(normalizeChatConfig(nextConfig, providerRuntimeConfigs))
  })
  const refresh = useMemoizedFn(async (): Promise<void> => {
    if (providerRuntimeConfigsReady) await state.refresh()
  })
  const provider = config?.provider
  const model = config?.model
  const freeModelsForDebug = openRouter?.useFreeModelsForDebug

  useEffect(() => {
    if (
      !provider ||
      freeModelsForDebug === undefined ||
      !providerAvailable ||
      (snapshot.status !== 'ready' && snapshot.status !== 'saved')
    )
      return
    const isOpenRouterProvider = modelCatalog.isOpenRouterCompatible(provider)
    const useFreeModelsForDebug = isOpenRouterProvider && model === OpenRouterFreeModelId
    if (!initialOpenRouterFreeDebugSyncAppliedRef.current) {
      initialOpenRouterFreeDebugSyncAppliedRef.current = true
      if (freeModelsForDebug && isOpenRouterProvider && !useFreeModelsForDebug) {
        void replaceConfig({ provider, model: OpenRouterFreeModelId })
        return
      }
    }
    if (freeModelsForDebug !== useFreeModelsForDebug)
      void setOpenRouterConfig({ useFreeModelsForDebug })
  }, [
    provider,
    model,
    freeModelsForDebug,
    providerAvailable,
    replaceConfig,
    setOpenRouterConfig,
    snapshot.status,
  ])

  useEffect(() => {
    if (providerRuntimeConfigsReady) void refresh()
  }, [providerRuntimeConfigsReady, refresh])

  useEffect(() => {
    if (!rendererIpcAvailable) return
    return rendererIpc.settings.onConfigChangedExternally((event) => {
      if (event.key === 'chat') void refresh()
    })
  }, [refresh])

  return {
    config,
    isSaving: snapshot.status === 'saving',
    error,
    saveState: {
      status:
        snapshot.status === 'saving' ? 'saving' : snapshot.status === 'saved' ? 'saved' : 'idle',
      message: snapshot.status === 'saving' ? t('common.saving') : null,
    },
    replaceConfig,
    refresh,
  }
}
