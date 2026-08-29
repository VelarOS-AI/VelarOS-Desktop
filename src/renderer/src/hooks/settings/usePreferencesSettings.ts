import type { AppLocale } from '@velaros-ai/agent/protocol'
import { useEffect, useMemo, useState } from 'react'

import type {
  PermissionConfirmationMode,
  SystemAdvancedRuntimeConfig,
  SystemNotificationPermissionStatus,
} from '@velaros/ipc'
import { useAppConfig, useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { useCloudAccount, useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

import { readNotificationPermission } from './notificationPermission'

type LanguageOptionValue = AppLocale | 'translation-keys'

interface PreferencesSelectControl<T extends string> {
  value: T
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
    onChange: (value: boolean) => void
    openDetails: () => void
  }
  advancedRuntime: {
    title: string
    workspaceSandboxEnabled: {
      label: string
      hint: string
      value: boolean
      disabled: boolean
      onChange: (value: boolean) => void
    }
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
  const featureAccess = useCloudFeatureAccess()
  const { openWebsitePage } = useCloudAccount()
  const { locale, setLocale, t } = useStableGlobalMessageTranslate()
  const {
    debugFeaturesEnabled,
    setDebugFeaturesEnabled,
    primaryColor,
    setPrimaryColor,
    showTranslationKeys,
    setShowTranslationKeys,
  } = useRendererPreferences()
  const { config: advancedRuntime, setConfig: setAdvancedRuntimeConfig } =
    useAppConfig().advancedRuntime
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
        value: 'ask-every-time',
        label: t('settings.permissionConfirmationModeAskEveryTimeLabel'),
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
      value: advancedRuntime.productAnalyticsEnabled,
      onChange: (productAnalyticsEnabled) => {
        updateAdvancedRuntimeConfig({
          productAnalyticsEnabled,
          ...(advancedRuntime.productAnalyticsNoticeResolved
            ? {
                productAnalyticsConsentDecision: productAnalyticsEnabled
                  ? ('allowed' as const)
                  : ('declined' as const),
                productAnalyticsConsentReceiptRecorded: false,
              }
            : {}),
        })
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
        value: advancedRuntime.permissionConfirmationMode,
        options: permissionConfirmationModeOptions,
        onChange: (permissionConfirmationMode) => {
          updateAdvancedRuntimeConfig({ permissionConfirmationMode })
        },
      },
      workspaceSandboxEnabled: {
        label: t('settings.workspaceSandboxEnabledLabel'),
        hint: t('settings.workspaceSandboxEnabledHint'),
        value: advancedRuntime.workspaceSandboxEnabled,
        disabled: !featureAccess.experimentalFeatures,
        onChange: (workspaceSandboxEnabled) => {
          updateAdvancedRuntimeConfig({ workspaceSandboxEnabled })
        },
      },
      systemNotificationsEnabled: {
        label: t('settings.systemNotificationsEnabledLabel'),
        hint: t('settings.systemNotificationsEnabledHint'),
        value: advancedRuntime.systemNotificationsEnabled && notificationPermission === 'granted',
        disabled: notificationPermission !== 'granted',
        onChange: (systemNotificationsEnabled) => {
          updateAdvancedRuntimeConfig({ systemNotificationsEnabled })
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
