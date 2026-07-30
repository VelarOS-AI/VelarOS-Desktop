import { useCallback, useEffect, useMemo, useState } from 'react'
import { isFiniteNumber, toNullable } from '@velaros-ai/core'

import type { AppResourcePluginCatalog } from '@velaros/ipc'
import { type AppResourcePluginId, type AppResourcePluginRecord, type BundledAppResourcePluginId } from '@velaros/ipc'

import { useResult } from '@hooks/app/useResult'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { getMarketplacePluginRecords } from './appResourcePluginMarketplace.pure'

type Translate = (key: MessageKey, params?: Record<string, string>) => string

/** 操作区三态：可下载 / 安装进行中 / 已装可启停。 */
export type AppResourcePluginActionViewModel =
  | { kind: 'install'; label: string }
  | { kind: 'progress'; percent: Nullable<number>; phaseLabel: string }
  | { kind: 'toggle'; enabled: boolean; label: string }

export interface AppResourcePluginCardViewModel {
  id: AppResourcePluginId
  title: string
  description: string
  versionLabel: Nullable<string>
  upstreamUrl: Nullable<string>
  upstreamLabel: string
  badgeLabel: Nullable<string>
  canAskModel: boolean
  errorLabel: Nullable<string>
  action: AppResourcePluginActionViewModel
}

export interface UseAppResourcePluginSettingsReturn {
  loading: boolean
  stateMessage: Nullable<string>
  plugins: AppResourcePluginCardViewModel[]
  refresh(): void
  install(id: AppResourcePluginId): void
  setEnabled(id: AppResourcePluginId, enabled: boolean): void
}

// 变量类型 Record<string,…> 供开放 id 索引；satisfies 对随包已知子集保持穷举（文案漏一个即红）。
const PluginCopyKeys: Record<string, { title: MessageKey; description: MessageKey }> = {
  codegraph: {
    title: 'settings.pluginCodeGraphTitle',
    description: 'settings.pluginCodeGraphDescription',
  },
  markitdown: {
    title: 'settings.pluginMarkItDownTitle',
    description: 'settings.pluginMarkItDownDescription',
  },
  cloakbrowser: {
    title: 'settings.pluginCloakBrowserTitle',
    description: 'settings.pluginCloakBrowserDescription',
  },
  computeruse: {
    title: 'settings.pluginComputerUseTitle',
    description: 'settings.pluginComputerUseDescription',
  },
  whisper: {
    title: 'settings.pluginWhisperTitle',
    description: 'settings.pluginWhisperDescription',
  },
  'airjelly-injector': {
    title: 'settings.pluginAirJellyInjectorTitle',
    description: 'settings.pluginAirJellyInjectorDescription',
  },
  'web-agent-bridge': {
    title: 'settings.pluginWebAgentBridgeTitle',
    description: 'settings.pluginWebAgentBridgeDescription',
  },
} satisfies Record<BundledAppResourcePluginId, { title: MessageKey; description: MessageKey }>

/** installer 失败原因码 → 用户可读文案。 */
const InstallErrorCopyKeys = {
  'manifest-unavailable': 'settings.pluginInstallErrorManifestUnavailable',
  'manifest-invalid': 'settings.pluginInstallErrorManifestInvalid',
  'manifest-missing-plugin': 'settings.pluginInstallErrorManifestMissingPlugin',
  'artifact-unavailable-for-platform': 'settings.pluginInstallErrorArtifactUnavailableForPlatform',
  'artifact-unavailable': 'settings.pluginInstallErrorArtifactUnavailable',
  'checksum-mismatch': 'settings.pluginInstallErrorChecksumMismatch',
  'plugin-activation-failed': 'settings.pluginInstallErrorActivationFailed',
} as const satisfies Record<string, MessageKey>

function translateInstallError(error: Nullable<string>, t: Translate): string {
  const key = error ? InstallErrorCopyKeys[error as keyof typeof InstallErrorCopyKeys] : undefined
  return t(key ?? 'settings.pluginInstallErrorGeneric')
}

/** 安装进行中/失败/常态 → 操作区与错误行。 */
function buildActionViewModel(
  plugin: AppResourcePluginRecord,
  t: Translate
): { action: AppResourcePluginActionViewModel; errorLabel: Nullable<string> } {
  const install = plugin.install

  if (install && install.phase !== 'failed') {
    switch (install.phase) {
      case 'downloading':
        return {
          errorLabel: null,
          action: isFiniteNumber(install.percent)
            ? {
                kind: 'progress',
                percent: install.percent,
                phaseLabel: t('settings.pluginInstallPhaseDownloading', {
                  percent: String(install.percent),
                }),
              }
            : {
                kind: 'progress',
                percent: null,
                phaseLabel: t('settings.pluginInstallPhaseDownloadingIndeterminate'),
              },
        }
      case 'verifying':
        return {
          errorLabel: null,
          action: {
            kind: 'progress',
            percent: null,
            phaseLabel: t('settings.pluginInstallPhaseVerifying'),
          },
        }
      case 'extracting':
        return {
          errorLabel: null,
          action: {
            kind: 'progress',
            percent: null,
            phaseLabel: t('settings.pluginInstallPhaseExtracting'),
          },
        }
      case 'activating':
        return {
          errorLabel: null,
          action: {
            kind: 'progress',
            percent: null,
            phaseLabel: t('settings.pluginInstallPhaseActivating'),
          },
        }
    }
  }

  if (install?.phase === 'failed')
    return {
      errorLabel: t('settings.pluginInstallFailed', {
        reason: translateInstallError(toNullable(install.error), t),
      }),
      action: { kind: 'install', label: t('settings.pluginInstallRetryAction') },
    }

  if (!plugin.installed)
    return {
      errorLabel: null,
      action: { kind: 'install', label: t('settings.pluginInstallAction') },
    }

  return {
    errorLabel: null,
    action: {
      kind: 'toggle',
      enabled: plugin.enabled,
      label: t('settings.pluginEnableSwitchLabel'),
    },
  }
}

function buildPluginViewModel(
  plugin: AppResourcePluginRecord,
  t: Translate
): AppResourcePluginCardViewModel {
  const copy = PluginCopyKeys[plugin.id]
  const version = plugin.runtime?.version?.trim()
  const { action, errorLabel } = buildActionViewModel(plugin, t)

  return {
    id: plugin.id,
    title: t(copy.title),
    description: t(copy.description),
    versionLabel: version ? t('settings.pluginVersion', { version }) : null,
    upstreamUrl: toNullable(plugin.upstreamUrl),
    upstreamLabel: t('settings.pluginUpstreamLink'),
    badgeLabel:
      plugin.audience === 'official'
        ? t('settings.pluginOfficialOnlyBadge')
        : plugin.audience === 'authorized'
          ? t('settings.pluginAuthorizedOnlyBadge')
          : null,
    canAskModel: plugin.audience === 'public',
    errorLabel,
    action,
  }
}

/** 插件市场展示 catalog 全集；安装状态只负责把操作映射为下载或启停。 */
function buildMarketplacePluginViewModels(
  catalog: Nullable<AppResourcePluginCatalog>,
  t: Translate
): AppResourcePluginCardViewModel[] {
  return getMarketplacePluginRecords(catalog).map((plugin) => buildPluginViewModel(plugin, t))
}

export function useAppResourcePluginSettings(): UseAppResourcePluginSettingsReturn {
  const { t } = useI18n()
  const { run, loading, error } = useResult()
  const [catalog, setCatalog] = useState<Nullable<AppResourcePluginCatalog>>(null)

  const refresh = useCallback((): void => {
    void run(
      () => rendererIpc.settings.listAppResourcePlugins(),
      (nextCatalog) => setCatalog(nextCatalog)
    )
  }, [run])

  useEffect(() => {
    refresh()
  }, [refresh])

  // 安装进度与启停结果由主进程实时推送，UI 不需要轮询。
  useEffect(
    () =>
      rendererIpc.settings.onAppResourcePluginsChanged((nextCatalog) => setCatalog(nextCatalog)),
    []
  )

  const install = useCallback(
    (id: AppResourcePluginId): void => {
      void run(
        () => rendererIpc.settings.installAppResourcePlugin({ id }),
        (nextCatalog) => setCatalog(nextCatalog)
      )
    },
    [run]
  )

  const setEnabled = useCallback(
    (id: AppResourcePluginId, enabled: boolean): void => {
      void run(
        () => rendererIpc.settings.setAppResourcePluginEnabled({ id, enabled }),
        (nextCatalog) => setCatalog(nextCatalog)
      )
    },
    [run]
  )

  const plugins = useMemo(() => buildMarketplacePluginViewModels(catalog, t), [catalog, t])

  const stateMessage =
    error?.message ?? (!catalog && !loading ? t('settings.pluginCatalogEmpty') : null)

  return {
    loading,
    stateMessage,
    plugins,
    refresh,
    install,
    setEnabled,
  }
}
