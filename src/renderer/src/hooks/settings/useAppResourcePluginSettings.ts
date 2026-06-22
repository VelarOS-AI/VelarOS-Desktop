import { useCallback, useEffect, useMemo, useState } from 'react'

import type {
  AppResourcePluginCapabilityStatus,
  AppResourcePluginCatalog,
  AppResourcePluginId,
  AppResourcePluginInstallSource,
  AppResourcePluginRecord,
  AppResourcePluginStatus,
} from '@velaros/core/types'
import type { BadgeProps } from '@velaros/ui/primitives/display/Badge'

import { useResult } from '@hooks/app/useResult'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

type BadgeVariant = NonNullable<BadgeProps['variant']>

export interface AppResourcePluginCapabilityViewModel {
  id: string
  label: string
  statusLabel: string
  badgeVariant: BadgeVariant
  reason: Nullable<string>
}

export interface AppResourcePluginCardViewModel {
  id: AppResourcePluginId
  title: string
  description: string
  statusLabel: string
  statusBadgeVariant: BadgeVariant
  sourceLabel: string
  installStateLabel: string
  versionLabel: Nullable<string>
  fallbackLabel: Nullable<string>
  missingLabel: Nullable<string>
  installActionLabel: string
  installActionDisabled: boolean
  capabilities: AppResourcePluginCapabilityViewModel[]
}

export interface UseAppResourcePluginSettingsReturn {
  loading: boolean
  stateMessage: Nullable<string>
  plugins: AppResourcePluginCardViewModel[]
  refresh(): void
}

const PluginCopyKeys = {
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
} as const satisfies Record<AppResourcePluginId, { title: MessageKey; description: MessageKey }>

const CapabilityCopyKeys = {
  'workbench-code-graph': 'settings.pluginCapabilityWorkbenchCodeGraph',
  'code-intelligence-tool': 'settings.pluginCapabilityCodeIntelligenceTool',
  'language-service-fallback': 'settings.pluginCapabilityLanguageServiceFallback',
  'convert-document-to-markdown': 'settings.pluginCapabilityConvertDocumentToMarkdown',
  'background-browser-delegate': 'settings.pluginCapabilityBackgroundBrowserDelegate',
  'foreground-webview-browser': 'settings.pluginCapabilityForegroundWebviewBrowser',
} as const satisfies Record<string, MessageKey>

const ReasonCopyKeys = {
  'built-in-language-services': 'settings.pluginReasonBuiltInLanguageServices',
  'foreground-webview-browser': 'settings.pluginReasonForegroundWebviewBrowser',
  'codegraph-resource-missing': 'settings.pluginReasonCodeGraphResourceMissing',
  'markitdown-resource-missing': 'settings.pluginReasonMarkItDownResourceMissing',
  'cloakbrowser-resource-missing': 'settings.pluginReasonCloakBrowserResourceMissing',
} as const satisfies Record<string, MessageKey>

function statusLabelKey(status: AppResourcePluginStatus): MessageKey {
  switch (status) {
    case 'available':
      return 'settings.pluginStatusAvailable'
    case 'fallback':
      return 'settings.pluginStatusFallback'
    case 'missing':
      return 'settings.pluginStatusMissing'
  }
}

function statusBadgeVariant(status: AppResourcePluginStatus): BadgeVariant {
  switch (status) {
    case 'available':
      return 'default'
    case 'fallback':
      return 'secondary'
    case 'missing':
      return 'destructive'
  }
}

function sourceLabelKey(source: AppResourcePluginInstallSource): MessageKey {
  switch (source) {
    case 'app-resource':
      return 'settings.pluginSourceAppResource'
    case 'node-package':
      return 'settings.pluginSourceNodePackage'
    case 'not-installed':
      return 'settings.pluginSourceNotInstalled'
  }
}

function capabilityStatusLabelKey(status: AppResourcePluginCapabilityStatus): MessageKey {
  switch (status) {
    case 'available':
      return 'settings.pluginCapabilityStatusAvailable'
    case 'fallback':
      return 'settings.pluginCapabilityStatusFallback'
    case 'disabled':
      return 'settings.pluginCapabilityStatusDisabled'
  }
}

function capabilityBadgeVariant(status: AppResourcePluginCapabilityStatus): BadgeVariant {
  switch (status) {
    case 'available':
      return 'default'
    case 'fallback':
      return 'secondary'
    case 'disabled':
      return 'outline'
  }
}

function translateOptionalReason(
  reason: Nullable<string>,
  t: (key: MessageKey) => string
): Nullable<string> {
  if (!reason) return null
  const key = ReasonCopyKeys[reason as keyof typeof ReasonCopyKeys]
  return key ? t(key) : reason
}

function buildPluginViewModel(
  plugin: AppResourcePluginRecord,
  t: (key: MessageKey, params?: Record<string, string>) => string
): AppResourcePluginCardViewModel {
  const copy = PluginCopyKeys[plugin.id]
  const version = plugin.runtime?.version?.trim()
  const fallbackReason = translateOptionalReason(toNullable(plugin.fallbackReason), t)
  const missingReason = translateOptionalReason(toNullable(plugin.missingReason), t)

  return {
    id: plugin.id,
    title: t(copy.title),
    description: t(copy.description),
    statusLabel: t(statusLabelKey(plugin.status)),
    statusBadgeVariant: statusBadgeVariant(plugin.status),
    sourceLabel: t(sourceLabelKey(plugin.installSource)),
    installStateLabel: plugin.installed
      ? t('settings.pluginInstalled')
      : t('settings.pluginNotInstalled'),
    versionLabel: version
      ? t('settings.pluginVersion', { version })
      : t('settings.pluginVersionUnavailable'),
    fallbackLabel:
      plugin.fallbackAvailable && fallbackReason
        ? t('settings.pluginFallbackTemplate', { reason: fallbackReason })
        : null,
    missingLabel: missingReason,
    installActionLabel: plugin.canInstall
      ? t('settings.pluginInstallAction')
      : t('settings.pluginInstallActionUnavailable'),
    installActionDisabled: !plugin.canInstall,
    capabilities: plugin.capabilities.map((capability) => {
      const capabilityKey =
        CapabilityCopyKeys[capability.id as keyof typeof CapabilityCopyKeys]
      return {
        id: capability.id,
        label: capabilityKey ? t(capabilityKey) : capability.id,
        statusLabel: t(capabilityStatusLabelKey(capability.status)),
        badgeVariant: capabilityBadgeVariant(capability.status),
        reason: translateOptionalReason(toNullable(capability.reason), t),
      }
    }),
  }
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

  const plugins = useMemo(
    () => (catalog?.plugins ?? []).map((plugin) => buildPluginViewModel(plugin, t)),
    [catalog?.plugins, t]
  )

  const stateMessage =
    error?.message ?? (!catalog && !loading ? t('settings.pluginCatalogEmpty') : null)

  return {
    loading,
    stateMessage,
    plugins,
    refresh,
  }
}
