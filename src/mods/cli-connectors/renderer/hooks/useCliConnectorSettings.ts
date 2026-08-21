import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CliConnectorCatalog, CliConnectorRecord } from '@velaros-ai/cli'
import { toNullable } from '@velaros-ai/core'

import { useResult } from '@/hooks/app/useResult'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

type Translate = (key: MessageKey, params?: Record<string, string>) => string

/** 操作区：可安装 / 安装进行中 / 去登录 / 终态（就绪或异常，仅展示状态）。 */
type CliConnectorActionViewModel =
  | { kind: 'install'; label: string }
  | { kind: 'progress'; phaseLabel: string }
  | { kind: 'auth'; label: string }
  | { kind: 'status' }

export type CliConnectorStatusTone = 'checking' | 'ready' | 'missing' | 'unauthenticated' | 'error'

export interface CliConnectorCardViewModel {
  id: string
  title: string
  executable: string
  description: string
  versionLabel: Nullable<string>
  statusLabel: string
  statusTone: CliConnectorStatusTone
  upstreamUrl: Nullable<string>
  upstreamLabel: string
  errorLabel: Nullable<string>
  action: CliConnectorActionViewModel
  /** ask-model 引导按钮的意图：装还是配鉴权；null 表示不展示该按钮。 */
  askModelKind: Nullable<'install' | 'auth'>
}

interface UseCliConnectorSettingsReturn {
  loading: boolean
  stateMessage: Nullable<string>
  connectors: CliConnectorCardViewModel[]
  refresh(): void
  install(id: string): void
}

const StatusToneCopy: Record<CliConnectorStatusTone, MessageKey> = {
  checking: 'settings.cliConnectorStatusChecking',
  ready: 'settings.cliConnectorStatusReady',
  missing: 'settings.cliConnectorStatusMissing',
  unauthenticated: 'settings.cliConnectorStatusUnauthenticated',
  error: 'settings.cliConnectorStatusError',
}

function toStatusTone(record: CliConnectorRecord): CliConnectorStatusTone {
  switch (record.status) {
    case 'checking':
      return 'checking'
    case 'ready':
      return 'ready'
    case 'missing':
      return 'missing'
    case 'unauthenticated':
      return 'unauthenticated'
    default:
      return 'error'
  }
}

/** 记录 → 操作区 + 错误行 + ask-model 意图。 */
function buildAction(
  record: CliConnectorRecord,
  t: Translate
): {
  action: CliConnectorActionViewModel
  errorLabel: Nullable<string>
  askModelKind: Nullable<'install' | 'auth'>
} {
  const install = record.install

  if (install?.phase === 'installing')
    return {
      errorLabel: null,
      askModelKind: null,
      action: { kind: 'progress', phaseLabel: t('settings.cliConnectorInstalling') },
    }

  if (install?.phase === 'failed')
    return {
      errorLabel: t('settings.cliConnectorInstallFailed', {
        reason: translateInstallError(toNullable(install.error), t),
      }),
      askModelKind: 'install',
      action: { kind: 'install', label: t('settings.cliConnectorRetryAction') },
    }

  if (record.status === 'missing')
    return {
      errorLabel: null,
      askModelKind: 'install',
      action: { kind: 'install', label: t('settings.cliConnectorInstallAction') },
    }

  if (record.status === 'unauthenticated')
    return {
      errorLabel: null,
      askModelKind: 'auth',
      action: { kind: 'auth', label: t('settings.cliConnectorAuthAction') },
    }

  if (record.status === 'error')
    return {
      errorLabel: toNullable(record.error),
      askModelKind: 'install',
      action: { kind: 'status' },
    }

  return { errorLabel: null, askModelKind: null, action: { kind: 'status' } }
}

function translateInstallError(error: Nullable<string>, t: Translate): string {
  if (error === 'no-install-command-for-platform')
    return t('settings.cliConnectorInstallFailedNoCommand')
  if (error === 'install-timeout') return t('settings.cliConnectorInstallTimeout')
  return error ?? ''
}

function buildCardViewModel(record: CliConnectorRecord, t: Translate): CliConnectorCardViewModel {
  const tone = toStatusTone(record)
  const { action, errorLabel, askModelKind } = buildAction(record, t)

  return {
    id: record.id,
    title: record.name,
    executable: record.executable,
    description: record.description,
    versionLabel: record.versionLabel
      ? t('settings.cliConnectorVersion', { version: record.versionLabel })
      : null,
    statusLabel: t(StatusToneCopy[tone]),
    statusTone: tone,
    upstreamUrl: toNullable(record.upstreamUrl),
    upstreamLabel: t('settings.cliConnectorUpstreamLink'),
    errorLabel,
    action,
    askModelKind,
  }
}

export function useCliConnectorSettings(): UseCliConnectorSettingsReturn {
  const { t } = useI18n()
  const { run, loading, error } = useResult()
  const [catalog, setCatalog] = useState<Nullable<CliConnectorCatalog>>(null)

  // 进页面只加载一次（后端首次会探一次、之后复用缓存）；显式刷新才重探。
  const refresh = useCallback((): void => {
    void run(
      () => rendererIpc.settings.listCliConnectors({ refresh: true }),
      (next) => setCatalog(next)
    )
  }, [run])

  useEffect(() => {
    void run(
      () => rendererIpc.settings.listCliConnectors(),
      (next) => setCatalog(next)
    )
  }, [run])

  // 安装进度/完成态由主进程实时推送，无需轮询。
  useEffect(() => rendererIpc.settings.onCliConnectorsChanged((next) => setCatalog(next)), [])

  const install = useCallback(
    (id: string): void => {
      void run(
        () => rendererIpc.settings.installCliConnector({ id }),
        (next) => setCatalog(next)
      )
    },
    [run]
  )

  const connectors = useMemo(
    () => (catalog?.connectors ?? []).map((record) => buildCardViewModel(record, t)),
    [catalog?.connectors, t]
  )

  const stateMessage =
    error?.message ?? (!catalog && !loading ? t('settings.cliConnectorLoading') : null)

  return { loading, stateMessage, connectors, refresh, install }
}
