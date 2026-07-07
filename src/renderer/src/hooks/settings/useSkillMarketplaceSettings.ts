import { useCallback, useEffect, useMemo, useState } from 'react'

import { Result } from '@velaros/core/result'
import type { SkillMarketCatalog, SkillMarketEntry, SkillSummary } from '@velaros/core/types'

import { useResult } from '@hooks/app/useResult'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

type Translate = (key: MessageKey, params?: Record<string, string>) => string

function isDefaultEnabled(value: boolean | undefined): boolean {
  return isUndefined(value) || value
}

export interface InstalledSkillCardViewModel {
  id: string
  name: string
  description: string
  versionLabel: Nullable<string>
  updatedLabel: string
  deletable: boolean
  revealable: boolean
}

export interface MarketSkillCardViewModel {
  id: string
  name: string
  description: string
  versionLabel: string
  action:
    | { kind: 'install'; label: string }
    | { kind: 'update'; label: string }
    | { kind: 'installed'; label: string }
    | { kind: 'busy'; label: string }
  errorLabel: Nullable<string>
}

export interface SkillPreviewViewModel {
  open: boolean
  title: string
  content: string
}

export interface UseSkillMarketplaceSettingsReturn {
  loading: boolean
  installed: InstalledSkillCardViewModel[]
  market: MarketSkillCardViewModel[]
  marketErrorLabel: Nullable<string>
  preview: SkillPreviewViewModel
  openPreview(id: string): void
  closePreview(): void
  importFile(): void
  exportFile(id: string): void
  deleteSkill(id: string): void
  revealSkill(id: string): void
  installFromMarket(id: string): void
  refresh(): void
}

/** installer/store 抛出的原因码 → 用户可读文案。 */
const SkillErrorCopyKeys = {
  'skill-market-unavailable': 'settings.skillErrorMarketUnavailable',
  'skill-manifest-invalid': 'settings.skillErrorManifestInvalid',
  'skill-market-entry-missing': 'settings.skillErrorEntryMissing',
  'skill-checksum-mismatch': 'settings.skillErrorChecksumMismatch',
  'skill-frontmatter-name-missing': 'settings.skillErrorFrontmatterName',
  'skill-body-empty': 'settings.skillErrorBodyEmpty',
  'skill-import-unreadable': 'settings.skillErrorImportUnreadable',
  'skill-import-md-only': 'settings.skillErrorImportMdOnly',
} as const satisfies Record<string, MessageKey>

function translateSkillError(error: Nullable<string>, t: Translate): string {
  const key = error ? SkillErrorCopyKeys[error as keyof typeof SkillErrorCopyKeys] : undefined
  return key ? t(key) : (error ?? t('settings.skillErrorGeneric'))
}

function buildInstalledViewModel(
  skill: SkillSummary,
  t: Translate,
  locale: string
): InstalledSkillCardViewModel {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    versionLabel: skill.version ? t('settings.skillVersion', { version: skill.version }) : null,
    updatedLabel:
      skill.sourceKind === 'builtin'
        ? t('settings.skillBuiltInBadge')
        : t('settings.skillUpdatedAt', {
            date: new Date(skill.updatedAt).toLocaleDateString(locale),
          }),
    deletable: isDefaultEnabled(skill.deletable),
    revealable: isDefaultEnabled(skill.revealable),
  }
}

function buildMarketViewModel(entry: SkillMarketEntry, t: Translate): MarketSkillCardViewModel {
  const busy = entry.install?.phase === 'installing'
  const failed = entry.install?.phase === 'failed'

  const action: MarketSkillCardViewModel['action'] = busy
    ? { kind: 'busy', label: t('settings.skillInstallingLabel') }
    : entry.installState === 'installed' && !failed
      ? { kind: 'installed', label: t('settings.skillInstalledBadge') }
      : entry.installState === 'update-available'
        ? { kind: 'update', label: t('settings.skillUpdateAction') }
        : { kind: 'install', label: t('settings.skillInstallAction') }

  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    versionLabel: t('settings.skillVersion', { version: entry.version }),
    action,
    errorLabel: failed
      ? t('settings.skillInstallFailed', {
          reason: translateSkillError(toNullable(entry.install?.error), t),
        })
      : null,
  }
}

export function useSkillMarketplaceSettings(): UseSkillMarketplaceSettingsReturn {
  const { t, locale } = useI18n()
  const { run, loading } = useResult()
  const [installedSkills, setInstalledSkills] = useState<SkillSummary[]>([])
  const [marketCatalog, setMarketCatalog] = useState<Nullable<SkillMarketCatalog>>(null)
  const [marketError, setMarketError] = useState<Nullable<string>>(null)
  const [previewState, setPreviewState] =
    useState<Nullable<{ title: string; content: string }>>(null)

  const refreshMarket = useCallback((): void => {
    void rendererIpc.settings.listSkillMarket().then((result) => {
      Result.match(result, {
        ok: (catalog) => {
          setMarketCatalog(catalog)
          setMarketError(null)
        },
        fail: (error) => setMarketError(error.message),
      })
    })
  }, [])

  const refresh = useCallback((): void => {
    void run(
      () => rendererIpc.settings.listSkills(),
      (skills) => setInstalledSkills(skills)
    )
    refreshMarket()
  }, [refreshMarket, run])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => rendererIpc.settings.onSkillsChanged((skills) => setInstalledSkills(skills)), [])
  useEffect(
    () =>
      rendererIpc.settings.onSkillMarketChanged((catalog) => {
        setMarketCatalog(catalog)
        setMarketError(null)
      }),
    []
  )

  const importFile = useCallback((): void => {
    void run(
      () => rendererIpc.settings.importSkillFile(),
      () => undefined
    )
  }, [run])

  const exportFile = useCallback((id: string): void => {
    void rendererIpc.settings.exportSkillFile({ id })
  }, [])

  const deleteSkill = useCallback(
    (id: string): void => {
      void run(
        () => rendererIpc.settings.deleteSkill({ id }),
        (skills) => setInstalledSkills(skills)
      )
    },
    [run]
  )

  const revealSkill = useCallback((id: string): void => {
    void rendererIpc.settings.revealSkillInFolder({ id })
  }, [])

  const installFromMarket = useCallback((id: string): void => {
    void rendererIpc.settings.installSkillFromMarket({ id })
  }, [])

  const openPreview = useCallback(
    (id: string): void => {
      const skill = installedSkills.find((candidate) => candidate.id === id)
      void run(
        () => rendererIpc.settings.readSkill({ id }),
        (content) => setPreviewState({ title: skill?.name ?? id, content })
      )
    },
    [installedSkills, run]
  )

  const closePreview = useCallback((): void => setPreviewState(null), [])

  const installed = useMemo(
    () => installedSkills.map((skill) => buildInstalledViewModel(skill, t, locale)),
    [installedSkills, locale, t]
  )
  const market = useMemo(
    () => (marketCatalog?.entries ?? []).map((entry) => buildMarketViewModel(entry, t)),
    [marketCatalog?.entries, t]
  )
  const marketErrorLabel = marketError ? translateSkillError(marketError, t) : null

  return {
    loading,
    installed,
    market,
    marketErrorLabel,
    preview: {
      open: isPresent(previewState),
      title: previewState?.title ?? '',
      content: previewState?.content ?? '',
    },
    openPreview,
    closePreview,
    importFile,
    exportFile,
    deleteSkill,
    revealSkill,
    installFromMarket,
    refresh,
  }
}
