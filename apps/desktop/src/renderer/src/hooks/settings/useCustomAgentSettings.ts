import { useCallback, useEffect, useMemo, useState } from 'react'
import { isPresent, toNullable, toOptional } from '@velaros-ai/core'

import type {
  DesktopCustomAgentDescriptor,
  DesktopModMarketCatalog,
  DesktopModMarketEntry,
} from '@velaros/ipc'

import { useResult } from '@hooks/app/useResult'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

type Translate = (key: MessageKey, params?: Record<string, string>) => string

export interface CustomAgentCardViewModel {
  id: string
  name: string
  description: string
  baseLabel: string
  /** 更新时间；来源不是本地文件（无落盘时间）时为空。 */
  updatedLabel: Nullable<string>
  /** 来源标注：本地文件 / 来自某个 mod。 */
  sourceLabel: string
  /** 是否可在本页管理（编辑 / 删除 / 定位文件）；mod 来源恒为 false。 */
  manageable: boolean
}

export interface CustomAgentMarketCardViewModel {
  id: string
  name: string
  description: string
  versionLabel: string
  /** 来源信任标注：未签名产物标出来，不让免签名档冒充签名级。 */
  trustLabel: Nullable<string>
  action:
    | { kind: 'install'; label: string }
    | { kind: 'update'; label: string }
    | { kind: 'installed'; label: string }
    | { kind: 'busy'; label: string }
  /** 已装产物的卸载入口（两段式卸载走唯一安装器）；未装时为空。 */
  uninstallLabel: Nullable<string>
  errorLabel: Nullable<string>
}

export interface CustomAgentEditorViewModel {
  open: boolean
  /** null 表示新建。 */
  id: Nullable<string>
  content: string
  errorLabel: Nullable<string>
  saving: boolean
}

export interface UseCustomAgentSettingsReturn {
  loading: boolean
  agents: CustomAgentCardViewModel[]
  market: CustomAgentMarketCardViewModel[]
  marketErrorLabel: Nullable<string>
  preview: { open: boolean; title: string; content: string }
  editor: CustomAgentEditorViewModel
  openPreview(id: string): void
  closePreview(): void
  openCreateEditor(): void
  openEditEditor(id: string): void
  closeEditor(): void
  setEditorContent(content: string): void
  saveEditor(): void
  importFile(): void
  deleteAgent(id: string): void
  revealAgent(id: string): void
  installFromMarket(id: string): void
  uninstallFromMarket(id: string): void
  refresh(): void
}

/** 新建自定义 agent 的起始模板：frontmatter 必填项 + 提示词骨架。 */
const NewAgentTemplate = [
  '---',
  'name: My Agent',
  'description: 一句话说明这个 agent 擅长什么、什么情况下才该派它',
  'base: general',
  '# tools: project-files, web',
  '# model: <可选，覆盖模型 id>',
  '# readonly: true',
  '---',
  '',
  '在这里写这个子 agent 的系统提示词：职责、工作方式、输出要求。',
  '',
].join('\n')

const CustomAgentErrorCopyKeys = {
  'agent-frontmatter-name-missing': 'settings.agentErrorFrontmatterName',
  'agent-frontmatter-description-missing': 'settings.agentErrorFrontmatterDescription',
  'agent-body-empty': 'settings.agentErrorBodyEmpty',
  'agent-import-unreadable': 'settings.agentErrorImportUnreadable',
  'agent-market-unavailable': 'settings.agentErrorMarketUnavailable',
  'agent-manifest-invalid': 'settings.agentErrorManifestInvalid',
  'agent-market-entry-missing': 'settings.agentErrorEntryMissing',
  'agent-checksum-mismatch': 'settings.agentErrorChecksumMismatch',
} as const satisfies Record<string, MessageKey>

function translateAgentError(error: Nullable<string>, t: Translate): string {
  if (error?.startsWith('agent-base-invalid')) return t('settings.agentErrorBaseInvalid')
  if (error?.startsWith('agent-id-conflicts-builtin'))
    return t('settings.agentErrorIdConflictsBuiltin')
  const key = error
    ? CustomAgentErrorCopyKeys[error as keyof typeof CustomAgentErrorCopyKeys]
    : undefined
  return key ? t(key) : (error ?? t('settings.agentErrorGeneric'))
}

function buildCardViewModel(
  agent: DesktopCustomAgentDescriptor,
  t: Translate,
  locale: string
): CustomAgentCardViewModel {
  const sourceModId = agent.sourceModId
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    baseLabel: t('settings.agentBaseLabel', { base: agent.base }),
    // mod 贡献的 agent 正文随 mod 走，没有落盘时间可显示。
    updatedLabel: sourceModId
      ? null
      : t('settings.agentUpdatedAt', {
          date: new Date(agent.updatedAt).toLocaleDateString(locale),
        }),
    sourceLabel: sourceModId
      ? t('settings.agentSourceMod', { mod: sourceModId })
      : t('settings.agentSourceLocalFile'),
    manageable: agent.manageable,
  }
}

function buildMarketViewModel(
  entry: DesktopModMarketEntry,
  t: Translate
): CustomAgentMarketCardViewModel {
  const phase = entry.install?.phase
  const failed = phase === 'failed'
  const installed = entry.installState === 'installed' && !failed

  const action: CustomAgentMarketCardViewModel['action'] =
    phase === 'installing' || phase === 'uninstalling'
      ? {
          kind: 'busy',
          label:
            phase === 'uninstalling'
              ? t('settings.marketUninstallingLabel')
              : t('settings.agentInstallingLabel'),
        }
      : installed
        ? { kind: 'installed', label: t('settings.agentInstalledBadge') }
        : entry.installState === 'update-available'
          ? { kind: 'update', label: t('settings.agentUpdateAction') }
          : { kind: 'install', label: t('settings.agentInstallAction') }

  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    versionLabel: t('settings.agentVersion', { version: entry.version }),
    // 市场产物以 mod pack 形态落盘；未签名来源必须写在卡上（签名门只对声明 signed 的产物生效）。
    trustLabel:
      entry.trust === 'marketplace-signed' ? null : t('settings.marketUnsignedSourceBadge'),
    action,
    uninstallLabel:
      entry.installState === 'not-installed' ? null : t('settings.marketUninstallAction'),
    errorLabel: failed
      ? t('settings.agentInstallFailed', {
          reason: translateAgentError(toNullable(entry.install?.error), t),
        })
      : null,
  }
}

export function useCustomAgentSettings(): UseCustomAgentSettingsReturn {
  const { t, locale } = useI18n()
  const { run, loading } = useResult()
  const [descriptors, setDescriptors] = useState<DesktopCustomAgentDescriptor[]>([])
  const [marketCatalog, setMarketCatalog] = useState<Nullable<DesktopModMarketCatalog>>(null)
  const [marketError, setMarketError] = useState<Nullable<string>>(null)
  const [previewState, setPreviewState] =
    useState<Nullable<{ title: string; content: string }>>(null)
  const [editorState, setEditorState] =
    useState<
      Nullable<{ id: Nullable<string>; content: string; error: Nullable<string>; saving: boolean }>
    >(null)

  const refreshMarket = useCallback((): void => {
    void rendererIpc.customAgent.listCustomAgentMarket().then((result) => {
      if (result.ok) {
        setMarketCatalog(result.data)
        setMarketError(null)
      } else {
        setMarketError(result.error.message)
      }
    })
  }, [])

  const refresh = useCallback((): void => {
    void run(
      () => rendererIpc.customAgent.listCustomAgents(),
      (agents) => setDescriptors(agents)
    )
    refreshMarket()
  }, [refreshMarket, run])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(
    () => rendererIpc.customAgent.onCustomAgentsChanged((agents) => setDescriptors(agents)),
    []
  )
  useEffect(
    () =>
      rendererIpc.customAgent.onCustomAgentMarketChanged((catalog) => {
        setMarketCatalog(catalog)
        setMarketError(null)
      }),
    []
  )

  const openPreview = useCallback(
    (id: string): void => {
      const agent = descriptors.find((candidate) => candidate.id === id)
      void run(
        () => rendererIpc.customAgent.readCustomAgent({ id }),
        (content) => setPreviewState({ title: agent?.name ?? id, content })
      )
    },
    [descriptors, run]
  )

  const closePreview = useCallback((): void => setPreviewState(null), [])

  const openCreateEditor = useCallback((): void => {
    setEditorState({ id: null, content: NewAgentTemplate, error: null, saving: false })
  }, [])

  const openEditEditor = useCallback(
    (id: string): void => {
      void run(
        () => rendererIpc.customAgent.readCustomAgent({ id }),
        (content) => setEditorState({ id, content, error: null, saving: false })
      )
    },
    [run]
  )

  const closeEditor = useCallback((): void => setEditorState(null), [])

  const setEditorContent = useCallback((content: string): void => {
    setEditorState((state) => (state ? { ...state, content, error: null } : state))
  }, [])

  const saveEditor = useCallback((): void => {
    setEditorState((state) => {
      if (!state || state.saving) return state
      void rendererIpc.customAgent
        .saveCustomAgent({ id: toOptional(state.id), content: state.content })
        .then((result) => {
          if (result.ok) {
            setEditorState(null)
            return
          }
          setEditorState((current) =>
            current ? { ...current, saving: false, error: result.error.message } : current
          )
        })
      return { ...state, saving: true, error: null }
    })
  }, [])

  const importFile = useCallback((): void => {
    void run(
      () => rendererIpc.customAgent.importCustomAgentFile(),
      () => undefined
    )
  }, [run])

  const deleteAgent = useCallback(
    (id: string): void => {
      void run(
        () => rendererIpc.customAgent.deleteCustomAgent({ id }),
        (agents) => setDescriptors(agents)
      )
    },
    [run]
  )

  const revealAgent = useCallback((id: string): void => {
    void rendererIpc.customAgent.revealCustomAgentInFolder({ id })
  }, [])

  const installFromMarket = useCallback((id: string): void => {
    void rendererIpc.customAgent.installCustomAgentFromMarket({ id })
  }, [])

  const uninstallFromMarket = useCallback((id: string): void => {
    // 卸载结果经 CustomAgent_MarketChanged 推送市场态，列表由 CustomAgent_Changed 推送。
    void rendererIpc.customAgent.uninstallCustomAgentFromMarket({ id })
  }, [])

  const agents = useMemo(
    () => descriptors.map((descriptor) => buildCardViewModel(descriptor, t, locale)),
    [descriptors, locale, t]
  )
  const market = useMemo(
    () => (marketCatalog?.entries ?? []).map((entry) => buildMarketViewModel(entry, t)),
    [marketCatalog?.entries, t]
  )
  const marketErrorLabel = marketError ? translateAgentError(marketError, t) : null

  return {
    loading,
    agents,
    market,
    marketErrorLabel,
    preview: {
      open: isPresent(previewState),
      title: previewState?.title ?? '',
      content: previewState?.content ?? '',
    },
    editor: {
      open: isPresent(editorState),
      id: editorState?.id ?? null,
      content: editorState?.content ?? '',
      errorLabel: editorState?.error ? translateAgentError(editorState.error, t) : null,
      saving: !!editorState?.saving,
    },
    openPreview,
    closePreview,
    openCreateEditor,
    openEditEditor,
    closeEditor,
    setEditorContent,
    saveEditor,
    importFile,
    deleteAgent,
    revealAgent,
    installFromMarket,
    uninstallFromMarket,
    refresh,
  }
}
