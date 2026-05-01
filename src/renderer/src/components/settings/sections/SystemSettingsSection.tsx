import { type ReactElement, useEffect, useMemo, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  AppLocale,
  AutoVerificationMode,
  SystemDefaultEditorId,
  SystemDefaultEditorOption,
} from '@shared/types'
import { SystemDefaultEditorSystemId } from '@shared/constants/defaultEditor'
import { useRendererPreferences, useSystemConfig } from '@/hooks/app/AppConfigProvider'
import {
  Button,
  NumberInput,
  Select,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  Textarea,
} from '@/components/ui'
import { useChatConfig } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import styles from '@/styles/SettingsPage.module.css'

function DefaultEditorIcon({ iconDataUrl, label }: SystemDefaultEditorOption): ReactElement | null {
  if (!iconDataUrl) {
    return null
  }

  return <img className={styles.editorAppIcon} src={iconDataUrl} alt="" title={label} />
}

export function SystemSettingsSection(): ReactElement {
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
  const [projectDiscoveryFeedback, setProjectDiscoveryFeedback] = useState<{
    tone: 'success' | 'error' | 'info'
    message: string
  } | null>(null)
  const [detectedDefaultEditors, setDetectedDefaultEditors] = useState<SystemDefaultEditorOption[]>(
    []
  )
  type LanguageOptionValue = AppLocale | 'translation-keys'
  const languageOptions = [
    { value: 'zh-CN' as const, label: t('common.chinese') },
    { value: 'en-US' as const, label: t('common.english') },
    ...(debugFeaturesEnabled
      ? [{ value: 'translation-keys' as const, label: t('settings.languageTranslationKeysOption') }]
      : []),
  ] satisfies Array<{ value: LanguageOptionValue; label: string }>

  const selectedLanguage = debugFeaturesEnabled && showTranslationKeys ? 'translation-keys' : locale

  const autoVerificationOptions = [
    { value: 'off' as const, label: t('settings.autoVerificationOff') },
    { value: 'remind' as const, label: t('settings.autoVerificationRemind') },
    { value: 'quick' as const, label: t('settings.autoVerificationQuick') },
    { value: 'standard' as const, label: t('settings.autoVerificationStandard') },
  ] satisfies Array<{ value: AutoVerificationMode; label: string }>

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

  const defaultEditorOptions = useMemo(() => {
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
      icon: <DefaultEditorIcon {...option} />,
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

  return (
    <SettingsSection title={t('settings.tabSystem')}>
      <SettingsCard>
        <SettingsRow title={t('settings.languageLabel')} description={t('settings.languageHint')}>
          <Select<LanguageOptionValue>
            className={styles.selectControl}
            size="sm"
            value={selectedLanguage}
            options={languageOptions}
            onChange={(value) => {
              if (value === 'translation-keys') {
                void setShowTranslationKeys(true)
                return
              }

              void setLocale(value)
              void setShowTranslationKeys(false)
            }}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.autoVerificationLabel')}
          description={t('settings.autoVerificationHint')}
        >
          <Select
            className={styles.selectControl}
            size="sm"
            value={autoVerificationMode}
            options={autoVerificationOptions}
            onChange={(value) => {
              void setAutoVerificationMode(value)
            }}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.defaultEditorLabel')}
          description={t('settings.defaultEditorHint')}
        >
          <Select<SystemDefaultEditorId>
            className={styles.selectControl}
            size="sm"
            value={selectedDefaultEditor}
            options={defaultEditorOptions}
            onChange={(value) => {
              void setDefaultEditor(value)
            }}
          />
        </SettingsRow>

        <div className={styles.directorySection}>
          <div className={styles.directoryHeader}>
            <div className={styles.directoryMeta}>
              <p className={styles.directoryTitle}>{t('settings.projectDiscoveryRootsLabel')}</p>
              <p className={styles.directoryDescription}>
                {t('settings.projectDiscoveryRootsHint')}
              </p>
            </div>

            <div className={styles.directoryControl}>
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={isPickingScanRoot}
                onClick={() => {
                  void handleAddScanRoot()
                }}
              >
                {isPickingScanRoot
                  ? t('settings.projectDiscoveryPickingRoot')
                  : t('settings.projectDiscoveryAddRootAction')}
              </Button>
            </div>
          </div>

          {!!projectDiscovery.scanRoots.length && (
            <div className={styles.scanRootList}>
              {projectDiscovery.scanRoots.map((rootPath) => (
                <div key={rootPath} className={styles.scanRootItem}>
                  <div className={styles.scanRootPath} title={rootPath}>
                    {rootPath}
                  </div>
                  <div className={styles.scanRootActions}>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={() => {
                        void handleRemoveScanRoot(rootPath)
                      }}
                    >
                      {t('settings.projectDiscoveryRemoveRootAction')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {!!projectDiscoveryFeedback && (
            <div
              className={
                projectDiscoveryFeedback.tone === 'error'
                  ? styles.feedbackError
                  : projectDiscoveryFeedback.tone === 'success'
                    ? styles.feedbackSaved
                    : styles.feedbackSaving
              }
            >
              {projectDiscoveryFeedback.message}
            </div>
          )}
        </div>

        <SettingsRow
          title={t('settings.projectDiscoveryMaxDepthLabel')}
          description={t('settings.projectDiscoveryMaxDepthHint')}
        >
          <NumberInput
            className={styles.inputControl}
            size="sm"
            min={0}
            max={12}
            value={projectDiscovery.maxDepth}
            onChange={(value) => {
              void persistProjectDiscoveryConfig({ maxDepth: value })
            }}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.systemPromptAppendLabel')}
          description={t('settings.systemPromptAppendHint')}
          className={styles.multiControlRow}
        >
          <Textarea
            size="sm"
            className={styles.promptTextarea}
            value={config.systemPromptAppend}
            onChange={(event) => {
              void updateConfig({ systemPromptAppend: event.target.value })
            }}
            rows={2}
            placeholder={t('settings.systemPromptAppendPlaceholder')}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
