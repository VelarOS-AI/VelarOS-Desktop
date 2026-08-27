import { createElement, type ReactElement, useEffect, useId, useMemo, useState } from 'react'
import type {
  DefaultEditorSelectOption,
  ProjectDiscoveryRootItem,
} from '@mods/system/renderer/components/business/system'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import type {
  BrowserAutomationMode,
  BrowserSearchEngineId,
} from '@velaros-ai/browser/core/contracts'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { SystemDefaultEditorId } from '@velaros-ai/system/contracts'
import { type SelectOption } from '@velaros-ai/ui/primitives/forms/Select'

import type {
  PermissionConfirmationMode,
  SystemAdvancedRuntimeConfig,
  SystemDefaultEditorOption,
  SystemNotificationPermissionStatus,
} from '@velaros/ipc'

import {
  SystemDefaultEditorLightId,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'
import { getSystemDefaultEditorIconDataUrl } from '@shared/constants/defaultEditorIcons'
import { useAppConfig, useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'
import { useCloudAccount, useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

import { readNotificationPermission } from './notificationPermission'

interface PermissionConfirmationModeOption {
  value: PermissionConfirmationMode
  label: string
  tone?: 'danger'
}

const log = Log.tag('system-settings')

type LanguageOptionValue = AppLocale | 'translation-keys'

function GoogleLogoIcon(): ReactElement {
  return createElement(
    'svg',
    { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
    createElement('path', {
      fill: '#4285f4',
      d: 'M15.68 8.18c0-.55-.05-1.08-.14-1.59H8v3.01h4.31a3.69 3.69 0 0 1-1.6 2.42v1.98h2.58c1.51-1.39 2.39-3.44 2.39-5.82Z',
    }),
    createElement('path', {
      fill: '#34a853',
      d: 'M8 16c2.16 0 3.97-.72 5.29-1.95l-2.58-1.98c-.72.48-1.63.76-2.71.76-2.08 0-3.84-1.4-4.47-3.29H.86v2.04A7.99 7.99 0 0 0 8 16Z',
    }),
    createElement('path', {
      fill: '#fbbc05',
      d: 'M3.53 9.54A4.8 4.8 0 0 1 3.28 8c0-.54.09-1.06.25-1.54V4.42H.86A7.99 7.99 0 0 0 0 8c0 1.29.31 2.51.86 3.58l2.67-2.04Z',
    }),
    createElement('path', {
      fill: '#ea4335',
      d: 'M8 3.17c1.17 0 2.23.4 3.06 1.2l2.29-2.29C11.97.79 10.16 0 8 0A7.99 7.99 0 0 0 .86 4.42l2.67 2.04C4.16 4.57 5.92 3.17 8 3.17Z',
    })
  )
}

function BingLogoIcon(): ReactElement {
  const gradientId = useId().replace(/:/g, '')
  const highlightGradientId = `${gradientId}-bing-highlight`
  const baseGradientId = `${gradientId}-bing-base`
  const stemGradientId = `${gradientId}-bing-stem`

  return createElement(
    'svg',
    {
      width: 16,
      height: 16,
      viewBox: '86.7 -0.45 338.46 512.29',
      'aria-hidden': 'true',
    },
    createElement(
      'defs',
      null,
      createElement(
        'radialGradient',
        {
          id: highlightGradientId,
          cx: '-49.449',
          cy: '651.998',
          r: '.5',
          gradientTransform:
            'matrix(-346.4626 -399.8405 -287.7029 249.2952 170863.313 -181950.234)',
          gradientUnits: 'userSpaceOnUse',
        },
        createElement('stop', { offset: '0', stopColor: '#00cacc' }),
        createElement('stop', { offset: '1', stopColor: '#048fce' })
      ),
      createElement(
        'radialGradient',
        {
          id: baseGradientId,
          cx: '-49.633',
          cy: '652.268',
          r: '.5',
          gradientTransform: 'matrix(526.0025 -225.395 -375.6281 -876.6003 271248.438 561048.813)',
          gradientUnits: 'userSpaceOnUse',
        },
        createElement('stop', { offset: '0', stopColor: '#00bbec' }),
        createElement('stop', { offset: '1', stopColor: '#2756a9' })
      ),
      createElement(
        'linearGradient',
        {
          id: stemGradientId,
          x1: '145.867',
          x2: '145.867',
          y1: '512',
          y2: '69.801',
          gradientTransform: 'matrix(1 0 0 -1 0 512)',
          gradientUnits: 'userSpaceOnUse',
        },
        createElement('stop', { offset: '0', stopColor: '#00bbec' }),
        createElement('stop', { offset: '1', stopColor: '#2756a9' })
      )
    ),
    createElement('path', {
      fill: `url(#${highlightGradientId})`,
      fillRule: 'evenodd',
      clipRule: 'evenodd',
      d: 'M257.9 161.5c-9.4 1.1-16.6 8.8-17.3 18.4-.3 4.2-.2 4.4 9.2 28.7 21.5 55.3 26.7 68.6 27.6 70.4 2.1 4.5 5.1 8.8 8.8 12.6 2.9 2.9 4.7 4.5 7.9 6.6 5.6 3.7 8.4 4.8 30.2 11.2 21.2 6.3 32.8 10.5 42.8 15.4 13 6.4 22 13.7 27.7 22.4 4.1 6.2 7.7 17.4 9.3 28.6.6 4.4.6 14.1 0 18.1-1.3 8.6-4 15.8-8.1 21.9-2.2 3.2-1.4 2.7 1.7-1.2 8.9-11.1 18-30 22.6-47.2 5.6-20.8 6.4-43.1 2.2-64.3-8.1-41.2-34.1-76.7-70.7-96.7-2.3-1.3-11.1-5.8-22.9-12-1.8-.9-4.3-2.2-5.5-2.9-1.2-.6-3.7-1.9-5.5-2.9-1.8-.9-7-3.6-11.5-6s-9.6-5-11.3-5.9c-5.1-2.7-8.5-4.4-11-5.8-11.8-6.2-16.7-8.6-18.2-9.1s-5.3-1-6.2-1c0 .5-.9.6-1.8.7',
    }),
    createElement('path', {
      fill: `url(#${baseGradientId})`,
      d: 'M283.5 367.8c-.7.4-1.6.9-2 1.2-.5.3-1.5.9-2.3 1.4-2.9 1.8-10.8 6.6-17.5 10.8-4.4 2.7-5.1 3.1-10.7 6.6-2 1.2-4.1 2.6-4.7 2.9-.6.4-3.2 1.9-5.7 3.5s-7 4.3-9.8 6.1c-2.9 1.8-8 4.9-11.4 7s-7.9 4.9-9.9 6.1c-2.1 1.3-4 2.5-4.2 2.7-.4.3-18.8 11.7-28 17.4-7 4.3-15.1 7.1-23.4 8.2-3.9.5-11.2.5-15 0-10.5-1.4-20.1-5.3-28.3-11.5-3.2-2.4-9.3-8.5-11.7-11.6-5.5-7.4-9-15.3-10.9-24.3-.4-2.1-.8-3.8-.9-3.9-.2-.2.1 3 .7 7 .6 4.2 1.8 10.4 3.2 15.6 10.3 40.7 39.8 73.8 79.6 89.5 11.5 4.5 23 7.4 35.6 8.8 4.7.5 18.1.7 23.1.4 22.6-1.7 42.4-8.4 62.6-21.2 1.8-1.1 5.2-3.3 7.5-4.7 2.3-1.5 5.3-3.3 6.6-4.2 1.3-.8 2.8-1.8 3.4-2.1.6-.4 1.8-1.1 2.7-1.7s4.6-2.9 8.2-5.2l14.7-9.3 5-3.2.2-.1.6-.4.3-.2 3.7-2.3 12.8-8.1c16.3-10.3 21.2-13.9 28.8-21.3 3.2-3.1 7.9-8.4 8.2-9.1 0-.1.9-1.4 1.9-2.9 4-5.9 6.7-13.2 8-21.8.6-4 .6-13.7 0-18.1-1.2-8.5-3.9-18.1-6.8-24.3-4.8-10.1-15-19.2-29.7-26.6-4.1-2-8.2-3.9-8.7-3.9-.2 0-13.9 8.4-30.4 18.6s-30.8 19-31.8 19.7c-1 .6-2.7 1.7-3.8 2.3z',
    }),
    createElement('path', {
      fill: `url(#${stemGradientId})`,
      d: 'm86.7 318.8.1 71 .9 4.1c2.9 12.9 7.9 22.2 16.5 30.8 4.1 4.1 7.2 6.5 11.6 9.1 9.3 5.5 19.4 8.3 30.4 8.2 11.5 0 21.5-2.9 31.8-9.2 1.7-1.1 8.5-5.2 15.1-9.3l11.9-7.4V170.4c0-49.2-.1-78.4-.2-80.7-1-14.4-7-27.6-17.1-37.7-3.1-3.1-5.8-5.1-13.7-10.6-3.9-2.7-11.1-7.7-16-11-4.9-3.4-12.9-8.9-17.8-12.3s-12-8.3-15.6-10.8C117 2 116.4 1.7 114 .8c-3-1.1-6.2-1.5-9.2-1.1-8.8 1-15.9 7.3-17.7 16-.3 1.3-.3 19.3-.3 116.7v115.1z',
    })
  )
}

interface SystemSettingsSelectControl<T extends string> {
  value: T
  options: Array<SelectOption<T>>
  onChange: (value: T) => void
}

interface UseSystemSettingsReturn {
  title: string
  language: SystemSettingsSelectControl<LanguageOptionValue> & {
    label: string
    hint: string
  }
  browserSearchEngine: SystemSettingsSelectControl<BrowserSearchEngineId> & {
    label: string
    hint: string
  }
  browserAutomationMode: SystemSettingsSelectControl<BrowserAutomationMode> & {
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
    permissionConfirmationMode: {
      label: string
      hint: string
      value: PermissionConfirmationMode
      options: PermissionConfirmationModeOption[]
      onChange: (value: PermissionConfirmationMode) => void
    }
    systemNotificationsEnabled: {
      label: string
      hint: string
      value: boolean
      /** 未授予系统通知权限时禁用，无法开启。 */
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
  systemPromptAppend: {
    label: string
    hint: string
    value: string
    placeholder: string
    onChange: (value: string) => void
  }
}

interface UseDefaultEditorSettingsReturn {
  label: string
  hint: string
  value: SystemDefaultEditorId
  options: DefaultEditorSelectOption[]
  onChange: (value: SystemDefaultEditorId) => void
}

interface UseGitSettingsReturn {
  title: string
  githubToken: {
    label: string
    hint: string
    placeholder: string
    value: string
    onChange: (value: string) => void
  }
  privateKeyPath: {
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
  } = useAppConfig()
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
        if (!isDefaultEditorsRequestActive(generation)) return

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
  } = useAppConfig()

  return {
    title: t('settings.gitSettingsTitle'),
    githubToken: {
      label: t('settings.gitGithubTokenLabel'),
      hint: t('settings.gitGithubTokenHint'),
      placeholder: t('settings.gitGithubTokenPlaceholder'),
      value: config.githubToken,
      onChange: (githubToken) => {
        void setConfig({ githubToken })
      },
    },
    privateKeyPath: {
      label: t('settings.gitPrivateKeyPathLabel'),
      hint: t('settings.gitPrivateKeyPathHint'),
      placeholder: t('settings.gitPrivateKeyPathPlaceholder'),
      value: config.privateKeyPath || config.sshKeyPath,
      onChange: (privateKeyPath) => {
        void setConfig({ privateKeyPath, sshKeyPath: privateKeyPath })
      },
    },
  }
}

export function useSystemSettings(): UseSystemSettingsReturn {
  const featureAccess = useCloudFeatureAccess()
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
  const systemConfig = useAppConfig()
  const { config: browserConfig, setConfig: setBrowserConfig } = systemConfig.browser
  const { config: advancedRuntime, setConfig: setAdvancedRuntimeConfig } =
    systemConfig.advancedRuntime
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

  const browserSearchEngineOptions = useMemo(
    () =>
      [
        {
          value: 'google' as const,
          label: t('settings.browserSearchEngineGoogleLabel'),
          icon: createElement(GoogleLogoIcon),
        },
        {
          value: 'bing' as const,
          label: t('settings.browserSearchEngineBingLabel'),
          icon: createElement(BingLogoIcon),
        },
      ] satisfies Array<SelectOption<BrowserSearchEngineId>>,
    [t]
  )

  const browserAutomationModeOptions = useMemo(
    () =>
      [
        {
          value: 'webview' as const,
          label: t('settings.browserAutomationModeWebviewLabel'),
        },
        {
          value: 'external' as const,
          label: t('settings.browserAutomationModeExternalLabel'),
        },
      ] satisfies Array<SelectOption<BrowserAutomationMode>>,
    [t]
  )

  const updateAdvancedRuntimeConfig = useMemoizedFn(
    (patch: Partial<SystemAdvancedRuntimeConfig>): void => {
      void setAdvancedRuntimeConfig(patch)
    }
  )

  // 三档必须齐：`ask-every-time` 运行时真支持（ToolContext 那条 case），旧版「谨慎权限模式」
  // 的配置迁移还会把用户直接放进这一档。选项少一格的表现是设置页那一格空白（Select 的 value
  // 不在 options 里）、点开只有两个选项、选任何一个都永久离开当前档且回不去。
  const permissionConfirmationModeOptions: PermissionConfirmationModeOption[] = [
    { value: 'standard-open', label: t('settings.permissionConfirmationModeStandardOpenLabel') },
    {
      value: 'ask-every-time',
      label: t('settings.permissionConfirmationModeAskEveryTimeLabel'),
    },
    {
      value: 'never-ask',
      label: t('settings.permissionConfirmationModeNeverAskLabel'),
      tone: 'danger',
    },
  ]

  // 系统通知的「开启」与「权限」彻底拆开：开启只切应用开关，权限申请放在「权限」页。
  // 这里只读权限状态，用于未授权时禁用开关（无权限不能开）。
  const [notificationPermission, setNotificationPermission] =
    useState<SystemNotificationPermissionStatus>(readNotificationPermission)

  useEffect(() => {
    const refresh = (): void => setNotificationPermission(readNotificationPermission())
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])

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
      const pickedPath = Result.unwrap(await rendererIpc.system.pickDirectory())
      if (!pickedPath) return

      const discovery = projectDiscoveryLatest.current
      if (discovery.scanRoots.includes(pickedPath)) return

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
    browserSearchEngine: {
      label: t('settings.browserSearchEngineLabel'),
      hint: t('settings.browserSearchEngineHint'),
      value: browserConfig.searchEngine,
      options: browserSearchEngineOptions,
      onChange: (searchEngine) => {
        void setBrowserConfig({ searchEngine })
      },
    },
    browserAutomationMode: {
      label: t('settings.browserAutomationModeLabel'),
      hint: t('settings.browserAutomationModeHint'),
      value: browserConfig.automationMode,
      options: browserAutomationModeOptions,
      onChange: (automationMode) => {
        void setBrowserConfig({ automationMode })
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
      workspaceSandboxEnabled: {
        label: t('settings.workspaceSandboxEnabledLabel'),
        hint: t('settings.workspaceSandboxEnabledHint'),
        value: advancedRuntime.workspaceSandboxEnabled,
        disabled: !featureAccess.experimentalFeatures,
        onChange: (workspaceSandboxEnabled) => {
          updateAdvancedRuntimeConfig({ workspaceSandboxEnabled })
        },
      },
      permissionConfirmationMode: {
        label: t('settings.permissionConfirmationModeLabel'),
        hint: t('settings.permissionConfirmationModeHint'),
        value: advancedRuntime.permissionConfirmationMode,
        options: permissionConfirmationModeOptions,
        onChange: (permissionConfirmationMode) => {
          updateAdvancedRuntimeConfig({ permissionConfirmationMode })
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
