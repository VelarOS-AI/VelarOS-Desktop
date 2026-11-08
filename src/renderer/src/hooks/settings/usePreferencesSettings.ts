import { useEffect, useMemo, useState } from 'react'
import type {
  PermissionConfirmationMode,
  SystemAdvancedRuntimeConfig,
  SystemNotificationPermissionStatus,
} from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { useAppConfig, useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import type { AppConfigDomainStatus } from '@/hooks/app/provider/appContext.shared'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { readNotificationPermission } from './notificationPermission'

type LanguageOptionValue = AppLocale | 'translation-keys'

interface PreferencesSelectControl<T extends string> {
  value: Nullable<T>
  disabled?: boolean
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
}

interface PermissionConfirmationModeOption {
  value: PermissionConfirmationMode
  label: string
  tone?: 'danger'
}

interface UsePreferencesSettingsReturn {
  title: string
  configStatus: AppConfigDomainStatus
  language: PreferencesSelectControl<LanguageOptionValue> & {
    label: string
    hint: string
  }
  primaryColor: {
    label: string
    hint: string
    value: string
    onChange: (value: string) => void
  }
  productAnalytics: {
    label: string
    hint: string
    detailsLabel: string
    value: boolean
    disabled: boolean
    onChange: (value: boolean) => void
    openDetails: () => void
  }
  advancedRuntime: {
    title: string
    permissionConfirmationMode: PreferencesSelectControl<PermissionConfirmationMode> & {
      label: string
      hint: string
      options: PermissionConfirmationModeOption[]
    }
    systemNotificationsEnabled: {
      label: string
      hint: string
      value: boolean
      disabled: boolean
      onChange: (value: boolean) => void
    }
    debugFeaturesEnabled: {
      label: string
      hint: string
      value: boolean
      onChange: (value: boolean) => void
    }
  }
}

export function usePreferencesSettings(): UsePreferencesSettingsReturn {
  const { openWebsitePage } = useCloudAccount()
  const { locale, setLocale, t, messageLatest } = useStableGlobalMessageTranslate()
  const {
    debugFeaturesEnabled,
    setDebugFeaturesEnabled,
    primaryColor,
    setPrimaryColor,
    showTranslationKeys,
    setShowTranslationKeys,
  } = useRendererPreferences()
  const advancedConfig = useAppConfig().advancedRuntime
  const { config: advancedRuntime, setConfig: setAdvancedRuntimeConfig } = advancedConfig
  const [notificationPermission, setNotificationPermission] =
    useState<SystemNotificationPermissionStatus>(readNotificationPermission)

  useEffect(() => {
    const refresh = (): void => setNotificationPermission(readNotificationPermission())
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

  const languageOptions = useMemo(
    () => [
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
    ],
    [debugFeaturesEnabled, t]
  )

  const updateAdvancedRuntimeConfig = useMemoizedFn(
    (patch: Partial<SystemAdvancedRuntimeConfig>): void => {
      void setAdvancedRuntimeConfig(patch)
    }
  )

  const permissionConfirmationModeOptions = useMemo<PermissionConfirmationModeOption[]>(
    () => [
      {
        value: 'standard-open',
        label: t('settings.permissionConfirmationModeStandardOpenLabel'),
      },
      {
        value: 'never-ask',
        label: t('settings.permissionConfirmationModeNeverAskLabel'),
        tone: 'danger',
      },
    ],
    [t]
  )

  const selectedLanguage = debugFeaturesEnabled && showTranslationKeys ? 'translation-keys' : locale

  return {
    title: t('settings.tabPreferences'),
    configStatus: advancedConfig,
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
    primaryColor: {
      label: t('settings.primaryColorLabel'),
      hint: t('settings.primaryColorHint'),
      value: primaryColor,
      onChange: (color) => {
        void setPrimaryColor(color)
      },
    },
    productAnalytics: {
      label: t('settings.productAnalyticsLabel'),
      hint: t('settings.productAnalyticsHint'),
      detailsLabel: t('settings.productAnalyticsDetails'),
      value: advancedRuntime?.productAnalyticsEnabled ?? false,
      disabled: !advancedConfig.isReady || advancedConfig.isSaving,
      onChange: (productAnalyticsEnabled) => {
        void setAdvancedRuntimeConfig((current) => ({
          productAnalyticsEnabled,
          ...(current.productAnalyticsNoticeResolved
            ? {
                productAnalyticsConsentDecision: productAnalyticsEnabled
                  ? ('allowed' as const)
                  : ('declined' as const),
                productAnalyticsConsentReceiptRecorded: false,
              }
            : {}),
        }))
      },
      openDetails: () => {
        void openWebsitePage('privacy-product-improvement')
      },
    },
    advancedRuntime: {
      title: t('settings.advancedRuntimeLabel'),
      permissionConfirmationMode: {
        label: t('settings.permissionConfirmationModeLabel'),
        hint: t('settings.permissionConfirmationModeHint'),
        value: advancedRuntime?.permissionConfirmationMode ?? null,
        disabled: !advancedConfig.isReady || advancedConfig.isSaving,
        options: permissionConfirmationModeOptions,
        onChange: (permissionConfirmationMode) => {
          updateAdvancedRuntimeConfig({ permissionConfirmationMode })
        },
      },
      systemNotificationsEnabled: {
        label: t('settings.systemNotificationsEnabledLabel'),
        hint: t('settings.systemNotificationsEnabledHint'),
        value:
          !!advancedRuntime?.systemNotificationsEnabled && notificationPermission === 'granted',
        disabled:
          !advancedConfig.isReady ||
          advancedConfig.isSaving ||
          notificationPermission !== 'granted',
        onChange: (systemNotificationsEnabled) => {
          if (!systemNotificationsEnabled) {
            updateAdvancedRuntimeConfig({ systemNotificationsEnabled })
            return
          }
          try {
            const systemNotificationsPermissionStatus = readNotificationPermission()
            setNotificationPermission(systemNotificationsPermissionStatus)
            updateAdvancedRuntimeConfig({
              systemNotificationsEnabled,
              systemNotificationsPermissionStatus,
            })
          } catch (error) {
            messageLatest.current.error({
              title: t('settings.permissionOperationFailed'),
              description: translateAppErrorMessage(locale, error),
            })
          }
        },
      },
      debugFeaturesEnabled: {
        label: t('settings.debugFeaturesLabel'),
        hint: t('settings.debugFeaturesHint'),
        value: debugFeaturesEnabled,
        onChange: (checked) => {
          void setDebugFeaturesEnabled(checked)
        },
      },
    },
  }
}
