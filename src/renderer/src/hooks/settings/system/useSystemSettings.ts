import { useEffect, useMemo, useState } from 'react'
import { SystemDefaultEditorSystemId } from '@shared/constants/defaultEditor'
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
  ProjectDiscoveryFeedback,
  ProjectDiscoveryRootItem,
} from '@/components/business/system'
import { useRendererPreferences, useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@/hooks/chat'
import { useI18n } from '@/i18n'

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
  defaultEditor: {
    label: string
    hint: string
    value: SystemDefaultEditorId
    options: DefaultEditorSelectOption[]
    onChange: (value: SystemDefaultEditorId) => void
  }
  projectDiscoveryRoots: {
    title: string
    description: string
    addLabel: string
    roots: ProjectDiscoveryRootItem[]
    removeLabel: string
    addDisabled: boolean
    feedback: ProjectDiscoveryFeedback | null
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

export function useSystemSettings(): UseSystemSettingsReturn {
  const { locale, setLocale, t } = useI18n()
  const { debugFeaturesEnabled, showTranslationKeys, setShowTranslationKeys } =
    useRendererPreferences()
  const {
    autoVerificationMode,
    defaultEditor,
    projectDiscovery,
    setAutoVerificationMode,
    setDefaultEditor,
    setProjectDiscoveryConfig,
  } = useSystemConfig()
  const { config, updateConfig } = useChatConfig()
  const [isPickingScanRoot, setIsPickingScanRoot] = useState(false)
  const [projectDiscoveryFeedback, setProjectDiscoveryFeedback] =
    useState<ProjectDiscoveryFeedback | null>(null)
  const [detectedDefaultEditors, setDetectedDefaultEditors] = useState<SystemDefaultEditorOption[]>(
    []
  )

  useEffect(() => {
    let isMounted = true

    void window.api.listDefaultEditors().then((result) => {
      if (!isMounted) {
        return
      }

      try {
        setDetectedDefaultEditors(Result.unwrap(result))
      } catch {
        setDetectedDefaultEditors([])
      }
    })

    return () => {
      isMounted = false
    }
  }, [])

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

  const defaultEditorOptions = useMemo((): DefaultEditorSelectOption[] => {
    const systemOption = {
      id: SystemDefaultEditorSystemId,
      label: t('settings.defaultEditorSystem'),
      available: true,
      applicationPath: null,
      commandPath: null,
      iconDataUrl: null,
    } satisfies SystemDefaultEditorOption
    const options = detectedDefaultEditors.length > 0 ? detectedDefaultEditors : [systemOption]

    return options.map((option) => ({
      value: option.id,
      label:
        option.id === SystemDefaultEditorSystemId
          ? t('settings.defaultEditorSystem')
          : option.label,
      iconDataUrl: option.iconDataUrl,
    }))
  }, [detectedDefaultEditors, t])

  const selectedDefaultEditor = defaultEditorOptions.some(
    (option) => option.value === defaultEditor
  )
    ? defaultEditor
    : SystemDefaultEditorSystemId

  const persistProjectDiscoveryConfig = async (
    patch: Partial<typeof projectDiscovery>,
    successMessage?: string
  ): Promise<boolean> => {
    setProjectDiscoveryFeedback(null)

    try {
      Result.unwrap(await setProjectDiscoveryConfig(patch))
      if (successMessage) {
        setProjectDiscoveryFeedback({
          tone: 'success',
          message: successMessage,
        })
      }
      return true
    } catch (error) {
      setProjectDiscoveryFeedback({
        tone: 'error',
        message: AppError.from(error, 'IPC').message,
      })
      return false
    }
  }

  const handleAddScanRoot = async (): Promise<void> => {
    setIsPickingScanRoot(true)
    setProjectDiscoveryFeedback(null)

    try {
      const pickedPath = Result.unwrap(await window.api.pickDirectory())
      if (!pickedPath) {
        return
      }

      if (projectDiscovery.scanRoots.includes(pickedPath)) {
        setProjectDiscoveryFeedback({
          tone: 'info',
          message: t('settings.projectDiscoveryRootAlreadyAdded'),
        })
        return
      }

      await persistProjectDiscoveryConfig(
        {
          scanRoots: [...projectDiscovery.scanRoots, pickedPath],
        },
        t('settings.projectDiscoveryRootAdded')
      )
    } catch (error) {
      setProjectDiscoveryFeedback({
        tone: 'error',
        message: AppError.from(error, 'IPC').message,
      })
    } finally {
      setIsPickingScanRoot(false)
    }
  }

  const handleRemoveScanRoot = async (path: string): Promise<void> => {
    await persistProjectDiscoveryConfig(
      {
        scanRoots: projectDiscovery.scanRoots.filter((entry) => entry !== path),
      },
      t('settings.projectDiscoveryRootRemoved')
    )
  }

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
    defaultEditor: {
      label: t('settings.defaultEditorLabel'),
      hint: t('settings.defaultEditorHint'),
      value: selectedDefaultEditor,
      options: defaultEditorOptions,
      onChange: (value) => {
        void setDefaultEditor(value)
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
      feedback: projectDiscoveryFeedback,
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
