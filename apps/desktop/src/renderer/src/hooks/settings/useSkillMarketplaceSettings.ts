import { useCallback, useEffect, useMemo, useState } from 'react'
import { isFalse, isPresent,isUndefined, toNullable } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import type { DesktopModMarketCatalog, DesktopModMarketEntry, DesktopSkillSummary } from '@velaros/ipc'

import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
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
  /** 更新时间；来源不是本地文件（无落盘时间）时为空。 */
  updatedLabel: Nullable<string>
  /** 来源标注：本地文件 / 来自某个 mod；内置技能已由 updatedLabel 说明来历，此处为空。 */
  sourceLabel: Nullable<string>
  userVisible: boolean
  enabled: boolean
  toggleable: boolean
  toggleEnabledLabel: string
  systemKindLabel: Nullable<string>
  deletable: boolean
  revealable: boolean
}

export interface MarketSkillCardViewModel {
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
  confirmingDeleteSkillId: Nullable<string>
  openPreview(id: string): void
  closePreview(): void
  importFile(): void
  exportFile(id: string): void
  requestDeleteSkill(id: string): void
  cancelDeleteSkill(): void
  deleteSkill(id: string): void
  revealSkill(id: string): void
  setSkillEnabled(id: string, enabled: boolean): void
  installFromMarket(id: string): void
  uninstallFromMarket(id: string): void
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

function filterVisibleSkillSummaries(
  skills: readonly DesktopSkillSummary[],
  options: { includeHidden: boolean }
): DesktopSkillSummary[] {
  return skills.filter((skill) => options.includeHidden || isSkillVisibleInSettings(skill))
}

function isSystemBoundBuiltInSkill(skill: DesktopSkillSummary): boolean {
  return skill.sourceKind === 'builtin' && skill.systemKind === 'system-bound'
}

function isOptionalBuiltInEnhancement(skill: DesktopSkillSummary): boolean {
  return skill.sourceKind === 'builtin' && skill.systemKind === 'optional-enhancement'
}

function isSkillVisibleInSettings(skill: DesktopSkillSummary): boolean {
  if (skill.sourceKind === 'builtin') return isOptionalBuiltInEnhancement(skill)
  return !isFalse(skill.userVisible)
}

function isSkillToggleable(skill: DesktopSkillSummary): boolean {
  return !isSystemBoundBuiltInSkill(skill) && isDefaultEnabled(skill.toggleable)
}

function resolveSkillEnabled(skill: DesktopSkillSummary): boolean {
  return isSystemBoundBuiltInSkill(skill) || isDefaultEnabled(skill.enabled)
}

/** mod 技能没有落盘时间（正文随 mod 走），内置技能只说「系统内置」。 */
function resolveUpdatedLabel(
  skill: DesktopSkillSummary,
  t: Translate,
  locale: string
): Nullable<string> {
  if (skill.sourceKind === 'builtin') return t('settings.skillBuiltInBadge')
  if (skill.sourceKind === 'plugin') return null
  return t('settings.skillUpdatedAt', { date: new Date(skill.updatedAt).toLocaleDateString(locale) })
}

/** 来源标注：mod 技能标到具体 mod，本地文件技能标「本地文件」（停用哪个 mod 会带走什么，一眼可见）。 */
function resolveSourceLabel(skill: DesktopSkillSummary, t: Translate): Nullable<string> {
  if (skill.sourceKind === 'plugin')
    return t('settings.skillSourceMod', { mod: skill.sourceModId ?? '' })
  if (skill.sourceKind === 'global') return t('settings.skillSourceLocalFile')
  return null
}

function buildInstalledViewModel(
  skill: DesktopSkillSummary,
  t: Translate,
  locale: string
): InstalledSkillCardViewModel {
  const enabled = resolveSkillEnabled(skill)
  const toggleable = isSkillToggleable(skill)
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    versionLabel: skill.version ? t('settings.skillVersion', { version: skill.version }) : null,
    updatedLabel: resolveUpdatedLabel(skill, t, locale),
    sourceLabel: resolveSourceLabel(skill, t),
    userVisible: isSkillVisibleInSettings(skill),
    enabled,
    toggleable,
    toggleEnabledLabel: enabled
      ? t('settings.skillDisableAction')
      : t('settings.skillEnableAction'),
    systemKindLabel: isOptionalBuiltInEnhancement(skill)
      ? t('settings.skillOptionalEnhancementBadge')
      : isSystemBoundBuiltInSkill(skill)
        ? t('settings.skillSystemBoundBadge')
        : null,
    deletable: isDefaultEnabled(skill.deletable),
    revealable: isDefaultEnabled(skill.revealable),
  }
}

function buildInstalledSkillViewModels(
  skills: readonly DesktopSkillSummary[],
  options: { includeHidden: boolean; locale: string; t: Translate }
): InstalledSkillCardViewModel[] {
  return filterVisibleSkillSummaries(skills, options).map((skill) =>
    buildInstalledViewModel(skill, options.t, options.locale)
  )
}

function buildMarketViewModel(
  entry: DesktopModMarketEntry,
  t: Translate
): MarketSkillCardViewModel {
  const phase = entry.install?.phase
  const failed = phase === 'failed'
  const installed = entry.installState === 'installed' && !failed

  const action: MarketSkillCardViewModel['action'] =
    phase === 'installing' || phase === 'uninstalling'
      ? {
          kind: 'busy',
          label:
            phase === 'uninstalling'
              ? t('settings.marketUninstallingLabel')
              : t('settings.skillInstallingLabel'),
        }
      : installed
        ? { kind: 'installed', label: t('settings.skillInstalledBadge') }
        : entry.installState === 'update-available'
          ? { kind: 'update', label: t('settings.skillUpdateAction') }
          : { kind: 'install', label: t('settings.skillInstallAction') }

  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    versionLabel: t('settings.skillVersion', { version: entry.version }),
    // 市场产物以 mod pack 形态落盘；未签名来源必须写在卡上（签名门只对声明 signed 的产物生效）。
    trustLabel:
      entry.trust === 'marketplace-signed' ? null : t('settings.marketUnsignedSourceBadge'),
    action,
    uninstallLabel:
      entry.installState === 'not-installed' ? null : t('settings.marketUninstallAction'),
    errorLabel: failed
      ? t('settings.skillInstallFailed', {
          reason: translateSkillError(toNullable(entry.install?.error), t),
        })
      : null,
  }
}

export function useSkillMarketplaceSettings(): UseSkillMarketplaceSettingsReturn {
  const { t, locale } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { run, loading } = useResult()
  const [installedSkills, setInstalledSkills] = useState<DesktopSkillSummary[]>([])
  const [marketCatalog, setMarketCatalog] = useState<Nullable<DesktopModMarketCatalog>>(null)
  const [marketError, setMarketError] = useState<Nullable<string>>(null)
  const [previewState, setPreviewState] =
    useState<Nullable<{ title: string; content: string }>>(null)
  const [confirmingDeleteSkillId, setConfirmingDeleteSkillId] = useState<Nullable<string>>(null)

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

  const refreshSkills = useCallback((): void => {
    void run(
      () =>
        rendererIpc.settings.listSkills({
          includeHidden: debugFeaturesEnabled,
          includeDisabled: true,
        }),
      (skills) => setInstalledSkills(skills)
    )
  }, [debugFeaturesEnabled, run])

  const refresh = useCallback((): void => {
    refreshSkills()
    refreshMarket()
  }, [refreshMarket, refreshSkills])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(
    () =>
      rendererIpc.settings.onSkillsChanged(() => {
        refreshSkills()
      }),
    [refreshSkills]
  )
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

  const requestDeleteSkill = useCallback((id: string): void => {
    setConfirmingDeleteSkillId(id)
  }, [])

  const cancelDeleteSkill = useCallback((): void => {
    setConfirmingDeleteSkillId(null)
  }, [])

  const deleteSkill = useCallback(
    (id: string): void => {
      setConfirmingDeleteSkillId(null)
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

  const setSkillEnabled = useCallback(
    (id: string, enabled: boolean): void => {
      void run(
        () => rendererIpc.settings.setSkillEnabled({ id, enabled }),
        () => refreshSkills()
      )
    },
    [refreshSkills, run]
  )

  const installFromMarket = useCallback((id: string): void => {
    void rendererIpc.settings.installSkillFromMarket({ id })
  }, [])

  const uninstallFromMarket = useCallback(
    (id: string): void => {
      // 卸载结果经 Skill_MarketChanged 推送市场态；已装列表由 Skill_Changed 推送，故再拉一次。
      void rendererIpc.settings.uninstallSkillFromMarket({ id }).then(() => refreshSkills())
    },
    [refreshSkills]
  )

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
    () =>
      buildInstalledSkillViewModels(installedSkills, {
        includeHidden: debugFeaturesEnabled,
        locale,
        t,
      }),
    [debugFeaturesEnabled, installedSkills, locale, t]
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
    confirmingDeleteSkillId,
    preview: {
      open: isPresent(previewState),
      title: previewState?.title ?? '',
      content: previewState?.content ?? '',
    },
    openPreview,
    closePreview,
    importFile,
    exportFile,
    requestDeleteSkill,
    cancelDeleteSkill,
    deleteSkill,
    revealSkill,
    setSkillEnabled,
    installFromMarket,
    uninstallFromMarket,
    refresh,
  }
}

export { buildInstalledSkillViewModels, filterVisibleSkillSummaries }
