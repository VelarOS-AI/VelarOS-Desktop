import { useEffect, useMemo, useState } from 'react'

import {
  SystemDefaultEditorLightId,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'
import { getSystemDefaultEditorIconDataUrl } from '@shared/constants/defaultEditorIcons'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  AppLocale,
  AutoVerificationMode,
  SystemDefaultEditorId,
  SystemDefaultEditorOption,
} from '@shared/types'
import type {
  DefaultEditorSelectOption,
  ProjectDiscoveryRootItem,
} from '@components/business/system'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

const log = Log.tag('system-settings')

type LanguageOptionValue = AppLocale | 'translation-keys'

interface SystemSettingsSelectControl<T extends string> {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
}

interface UseSystemSettingsReturn {
  title: string
  language: SystemSettingsSelectControl<LanguageOptionValue> & {
    label: string
    hint: string
  }
  autoVerification: SystemSettingsSelectControl<AutoVerificationMode> & {
    label: string
    hint: string
  }
  projectDiscoveryRoots: {
    title: string
    description: string
    addLabel: string
    roots: ProjectDiscoveryRootItem[]
    removeLabel: string
    addDisabled: boolean
    onAddRoot: () => void
    onRemoveRoot: (path: string) => void
  }
  projectDiscoveryDepth: {
    label: string
    hint: string
    value: number
    min: number
    max: number
    onChange: (value: number) => void
  }
  systemPromptAppend: {
    label: string
    hint: string
    value: string
    placeholder: string
    onChange: (value: string) => void
  }
}

export interface UseDefaultEditorSettingsReturn {
  label: string
  hint: string
  value: SystemDefaultEditorId
  options: DefaultEditorSelectOption[]
  onChange: (value: SystemDefaultEditorId) => void
}

export interface UseGitSettingsReturn {
  sshKeyPath: {
    label: string
    hint: string
    placeholder: string
    value: string
    onChange: (value: string) => void
  }
}

export function useDefaultEditorSettings(): UseDefaultEditorSettingsReturn {
  const { t } = useStableGlobalMessageTranslate()
  const {
    execution: { defaultEditor, setDefaultEditor },
  } = useSystemConfig()
  const [detectedDefaultEditors, setDetectedDefaultEditors] = useState<SystemDefaultEditorOption[]>(
    []
  )
  const {
    abandonInFlightRequests: abandonDefaultEditorsRequest,
    completeIfActive: completeDefaultEditorsRequestIfActive,
    isActive: isDefaultEditorsRequestActive,
    start: startDefaultEditorsRequest,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    const generation = startDefaultEditorsRequest()

    void rendererIpc.settings
      .listDefaultEditors()
      .then((result) => {
        if (!isDefaultEditorsRequestActive(generation)) {
          return
        }

        try {
          setDetectedDefaultEditors(Result.unwrap(result))
        } catch (error) {
          log.debug('读取系统默认编辑器列表失败，使用空列表', {
            error: String(error),
          })
          setDetectedDefaultEditors([])
        }
      })
      .finally(() => {
        completeDefaultEditorsRequestIfActive(generation)
      })

    return () => {
      abandonDefaultEditorsRequest()
    }
  }, [
    abandonDefaultEditorsRequest,
    completeDefaultEditorsRequestIfActive,
    isDefaultEditorsRequestActive,
    startDefaultEditorsRequest,
  ])

  const defaultEditorOptions = useMemo((): DefaultEditorSelectOption[] => {
    const lightOption = {
      id: SystemDefaultEditorLightId,
      label: 'VelarOS Light',
      available: true,
      applicationPath: null,
      commandPath: null,
      iconDataUrl: getSystemDefaultEditorIconDataUrl(SystemDefaultEditorLightId),
    } satisfies SystemDefaultEditorOption
    const options =
      detectedDefaultEditors.length > 0
        ? detectedDefaultEditors.filter((option) => option.id !== SystemDefaultEditorSystemId)
        : [lightOption]

    return options.map((option) => ({
      value: option.id,
      label: option.label,
      iconDataUrl: option.iconDataUrl,
    }))
  }, [detectedDefaultEditors])

  const selectedDefaultEditor = defaultEditorOptions.some(
    (option) => option.value === defaultEditor
  )
    ? defaultEditor
    : SystemDefaultEditorLightId

  return {
    label: t('settings.defaultEditorLabel'),
    hint: t('settings.defaultEditorHint'),
    value: selectedDefaultEditor,
    options: defaultEditorOptions,
    onChange: (value) => {
      void setDefaultEditor(value)
    },
  }
}

export function useGitSettings(): UseGitSettingsReturn {
  const { t } = useStableGlobalMessageTranslate()
  const {
    git: { config, setConfig },
  } = useSystemConfig()

  return {
    sshKeyPath: {
      label: t('settings.gitSshKeyPathLabel'),
      hint: t('settings.gitSshKeyPathHint'),
      placeholder: t('settings.gitSshKeyPathPlaceholder'),
      value: config.sshKeyPath,
      onChange: (sshKeyPath) => {
        void setConfig({ sshKeyPath })
      },
    },
  }
}

export function useSystemSettings(): UseSystemSettingsReturn {
  const { locale, setLocale, t, messageLatest } = useStableGlobalMessageTranslate()
  const { debugFeaturesEnabled, showTranslationKeys, setShowTranslationKeys } =
    useRendererPreferences()
  const systemConfig = useSystemConfig()
  const { autoVerificationMode, setAutoVerificationMode } = systemConfig.execution
  const { config: projectDiscovery, setConfig: setProjectDiscoveryConfig } =
    systemConfig.projectDiscovery
  const { config, updateConfig } = useChatConfig()
  const [isPickingScanRoot, setIsPickingScanRoot] = useState(false)

  const projectDiscoveryLatest = useLatest(projectDiscovery)
  const setProjectDiscoveryConfigLatest = useLatest(setProjectDiscoveryConfig)

  const languageOptions = useMemo(
    () =>
      [
        { value: 'zh-CN' as const, label: t('common.chinese') },
        { value: 'en-US' as const, label: t('common.english') },
        ...(debugFeaturesEnabled
          ? [
              {
                value: 'translation-keys' as const,
                label: t('settings.languageTranslationKeysOption'),
              },
            ]
          : []),
      ] satisfies Array<{ value: LanguageOptionValue; label: string }>,
    [debugFeaturesEnabled, t]
  )

  const autoVerificationOptions = useMemo(
    () =>
      [
        { value: 'off' as const, label: t('settings.autoVerificationOff') },
        { value: 'remind' as const, label: t('settings.autoVerificationRemind') },
        { value: 'quick' as const, label: t('settings.autoVerificationQuick') },
        { value: 'standard' as const, label: t('settings.autoVerificationStandard') },
      ] satisfies Array<{ value: AutoVerificationMode; label: string }>,
    [t]
  )

  const persistProjectDiscoveryConfig = useMemoizedFn(
    async (patch: Partial<typeof projectDiscovery>): Promise<boolean> => {
      try {
        Result.unwrap(await setProjectDiscoveryConfigLatest.current(patch))
        return true
      } catch (error) {
        messageLatest.current.error({
          title: AppError.from(error, 'IPC').message,
        })
        return false
      }
    }
  )

  const handleAddScanRoot = useMemoizedFn(async (): Promise<void> => {
    setIsPickingScanRoot(true)

    try {
      const pickedPath = Result.unwrap(await rendererIpc.workspace.pickDirectory())
      if (!pickedPath) {
        return
      }

      const discovery = projectDiscoveryLatest.current
      if (discovery.scanRoots.includes(pickedPath)) {
        return
      }

      await persistProjectDiscoveryConfig({
        scanRoots: [...discovery.scanRoots, pickedPath],
      })
    } catch (error) {
      messageLatest.current.error({
        title: AppError.from(error, 'IPC').message,
      })
    } finally {
      setIsPickingScanRoot(false)
    }
  })

  const handleRemoveScanRoot = useMemoizedFn(async (path: string): Promise<void> => {
    const discovery = projectDiscoveryLatest.current
    await persistProjectDiscoveryConfig({
      scanRoots: discovery.scanRoots.filter((entry) => entry !== path),
    })
  })

  const selectedLanguage = debugFeaturesEnabled && showTranslationKeys ? 'translation-keys' : locale

  return {
    title: t('settings.tabSystem'),
    language: {
      label: t('settings.languageLabel'),
      hint: t('settings.languageHint'),
      value: selectedLanguage,
      options: languageOptions,
      onChange: (value) => {
        if (value === 'translation-keys') {
          void setShowTranslationKeys(true)
          return
        }

        void setLocale(value)
        void setShowTranslationKeys(false)
      },
    },
    autoVerification: {
      label: t('settings.autoVerificationLabel'),
      hint: t('settings.autoVerificationHint'),
      value: autoVerificationMode,
      options: autoVerificationOptions,
      onChange: (value) => {
        void setAutoVerificationMode(value)
      },
    },
    projectDiscoveryRoots: {
      title: t('settings.projectDiscoveryRootsLabel'),
      description: t('settings.projectDiscoveryRootsHint'),
      addLabel: isPickingScanRoot
        ? t('settings.projectDiscoveryPickingRoot')
        : t('settings.projectDiscoveryAddRootAction'),
      roots: projectDiscovery.scanRoots.map((rootPath) => ({ path: rootPath })),
      removeLabel: t('settings.projectDiscoveryRemoveRootAction'),
      addDisabled: isPickingScanRoot,
      onAddRoot: () => {
        void handleAddScanRoot()
      },
      onRemoveRoot: (rootPath) => {
        void handleRemoveScanRoot(rootPath)
      },
    },
    projectDiscoveryDepth: {
      label: t('settings.projectDiscoveryMaxDepthLabel'),
      hint: t('settings.projectDiscoveryMaxDepthHint'),
      value: projectDiscovery.maxDepth,
      min: 0,
      max: 12,
      onChange: (value) => {
        void persistProjectDiscoveryConfig({ maxDepth: value })
      },
    },
    systemPromptAppend: {
      label: t('settings.systemPromptAppendLabel'),
      hint: t('settings.systemPromptAppendHint'),
      value: config.systemPromptAppend,
      placeholder: t('settings.systemPromptAppendPlaceholder'),
      onChange: (systemPromptAppend) => {
        void updateConfig({ systemPromptAppend })
      },
    },
  }
}
