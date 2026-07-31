import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isBlank } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import {
  CustomModelProviderIds,
  isOpenRouterCompatibleProvider,
  OpenRouterFreeModelId,
} from '@velaros-ai/model/catalog'

import type { ChatConfig } from '@velaros/ipc'

import { DefaultChatConfig } from '@shared/constants/config'
import {
  getDesktopModelProviderPreset,
  getDesktopVisibleProviderModels,
} from '@shared/model/DesktopModelCatalog'
import { useChatConfigPersistence } from '@hooks/chat/config/useChatConfigPersistence'
import { useChatConfigProviderSync } from '@hooks/chat/config/useChatConfigProviderSync'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { createModelSelectOption } from '@utils/model/modelOptions.utils'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

import {
  normalizeChatConfig,
  serializeChatConfig,
  type UseChatConfigReturn,
} from './chatConfig.shared'
import {
  buildLoadedChatConfig,
  type ChatConfigUpdateOptions,
  type UseChatConfigStateOptions,
} from './chatConfigState.shared'

export function useChatConfigState({
  openRouter,
  providerRuntimeConfigs,
  setOpenRouterConfig,
  setProviderRuntimeConfig,
  t,
}: UseChatConfigStateOptions): UseChatConfigReturn {
  const [config, setConfig] = useState<ChatConfig>(DefaultChatConfig)
  const [isReady, setIsReady] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<Nullable<AppError>>(null)
  const configRef = useRef(config)
  const initialOpenRouterFreeDebugSyncAppliedRef = useRef(false)

  const setConfigState = useCallback((nextConfig: ChatConfig): void => {
    configRef.current = nextConfig
    setConfig(nextConfig)
  }, [])
  const { isSaving, saveState, persistConfig, persistByStrategy, rememberPersistedConfig } =
    useChatConfigPersistence({
      t,
      onErrorChange: setError,
      providerRuntimeConfigs,
    })
  const { completeIfActive, isActive, start: startRefreshGeneration } = useMonotonicAsyncRequest()
  const scheduleProviderRuntimeSync = useChatConfigProviderSync({
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
  })

  const replaceConfig = useCallback(
    async (nextConfig: ChatConfig, options?: ChatConfigUpdateOptions): Promise<void> => {
      const normalizedConfig = normalizeChatConfig(nextConfig, providerRuntimeConfigs)
      const currentSerialized = serializeChatConfig(configRef.current)
      const nextSerialized = serializeChatConfig(normalizedConfig)

      if (currentSerialized === nextSerialized) return

      setError(null)
      setConfigState(normalizedConfig)
      scheduleProviderRuntimeSync(normalizedConfig)
      await persistByStrategy(normalizedConfig, options?.persist ?? 'debounced')
    },
    [persistByStrategy, providerRuntimeConfigs, scheduleProviderRuntimeSync, setConfigState]
  )

  const updateConfig = useCallback(
    async (patch: Partial<ChatConfig>, options?: ChatConfigUpdateOptions): Promise<void> => {
      await replaceConfig(
        {
          ...configRef.current,
          ...patch,
        },
        options
      )
    },
    [replaceConfig]
  )

  useEffect(() => {
    if (!isReady) return

    const isOpenRouterProvider = isOpenRouterCompatibleProvider(config.provider)
    const useFreeModelsForDebug = isOpenRouterProvider && config.model === OpenRouterFreeModelId

    if (!initialOpenRouterFreeDebugSyncAppliedRef.current) {
      initialOpenRouterFreeDebugSyncAppliedRef.current = true

      if (openRouter.useFreeModelsForDebug && isOpenRouterProvider && !useFreeModelsForDebug) {
        void updateConfig({ model: OpenRouterFreeModelId }, { persist: 'immediate' })
        return
      }
    }

    if (openRouter.useFreeModelsForDebug !== useFreeModelsForDebug) {
      void setOpenRouterConfig({ useFreeModelsForDebug })
    }
  }, [
    config.model,
    config.provider,
    isReady,
    openRouter.useFreeModelsForDebug,
    setOpenRouterConfig,
    updateConfig,
  ])

  const refresh = useCallback(async (): Promise<void> => {
    const generation = startRefreshGeneration()

    try {
      setIsLoading(true)
      setError(null)

      const result = await rendererIpc.settings.getChatConfig()
      const data = Result.unwrap(result)
      const loadedConfig = buildLoadedChatConfig(data)
      const normalizedConfig = normalizeChatConfig(loadedConfig, providerRuntimeConfigs)

      if (!isActive(generation)) return

      setConfigState(normalizedConfig)
      rememberPersistedConfig(loadedConfig)
      setIsReady(true)
      scheduleProviderRuntimeSync(normalizedConfig)

      if (serializeChatConfig(normalizedConfig) !== serializeChatConfig(loadedConfig)) {
        void persistConfig(normalizedConfig, { silent: true })
      }
    } catch (loadError: any) {
      if (!isActive(generation)) return

      setError(AppError.from(loadError, 'IPC'))
      setIsReady(true)
    } finally {
      completeIfActive(generation, () => setIsLoading(false))
    }
  }, [
    completeIfActive,
    isActive,
    persistConfig,
    providerRuntimeConfigs,
    rememberPersistedConfig,
    scheduleProviderRuntimeSync,
    setConfigState,
    startRefreshGeneration,
  ])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Provider scripts 由 SystemConfig 中的序列化运行时配置直接投影。每次插件配置同步后
  // 重读 chat，后一次同步才保证主进程已经持久化 AirJelly 默认档位。
  useEffect(() => {
    if (!isReady || !providerRuntimeConfigs.some(({ provider }) => provider === 'airjelly')) return
    void refresh()
  }, [isReady, providerRuntimeConfigs, refresh])

  // 主进程绕开 renderer 改了 chat 配置（hook 控制面 `config_op patch --key chat`）后必须重读。
  //
  // 这份 state 是 chat 配置的**唯一写路径**，而每次写入都是"拿手上那份整块回写"：不重读的话
  // 补丁只活在磁盘上，随后任意一次 chat 写入（composer 改思考力度、甚至上面那条 refresh 归一化
  // 触发的 silent 回写）都会用补丁前的快照把它静默覆盖回去，命令层看不到任何报错。
  // system 那份的同款订阅在 `useSystemConfigState`——主进程两个 key 都在广播，接收端不能只接一半。
  useEffect(() => {
    if (!rendererIpcAvailable) return

    return rendererIpc.settings.onConfigChangedExternally((event) => {
      if (event.key === 'chat') void refresh()
    })
  }, [refresh])

  const modelOptions = useMemo(() => {
    const preset = getDesktopModelProviderPreset(config.provider, providerRuntimeConfigs)
    const values = [
      CustomModelProviderIds.includes(config.provider as (typeof CustomModelProviderIds)[number])
        ? config.model
        : '',
      ...getDesktopVisibleProviderModels(
        config.provider,
        preset.modelSuggestions,
        providerRuntimeConfigs
      ),
    ].filter((model, index, list) => !isBlank(model) && list.indexOf(model) === index)

    return values.map((model) =>
      createModelSelectOption(config.provider, model, t, providerRuntimeConfigs)
    )
  }, [config.model, config.provider, providerRuntimeConfigs, t])

  const updateModel = useCallback(
    async (model: string): Promise<void> => {
      if (configRef.current.model === model) return

      await updateConfig({ model }, { persist: 'immediate' })
    },
    [updateConfig]
  )

  return {
    config,
    modelOptions,
    isReady,
    isLoading,
    isSaving,
    error,
    saveState,
    updateConfig,
    replaceConfig,
    updateModel,
    refresh,
  }
}
