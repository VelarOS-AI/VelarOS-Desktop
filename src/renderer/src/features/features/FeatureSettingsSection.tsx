import { lazy, Suspense, type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import type { DesktopFeature } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { SettingsSection, SettingsStatus } from '@velaros-ai/ui/product/layout/Settings'
import { toNullable } from '@velaros-ai/velaros/core'

import { isFeatureInstalled } from './featureAvailability'
import { getTourCurrentStep, useTourStore } from '@/features/onboarding/model/tourController'
import { useI18n } from '@/i18n/core/I18nContext'

import { FeatureInstallProgress } from './FeatureInstallProgress'
import { FeatureTransferButton, FeatureImportControls } from './FeatureFileControls'
import { FeatureIcon, featureSource } from './FeatureIcon'
import { useFeatureSettings } from './useFeatureSettings'

import styles from '@/styles/features/FeatureSettingsSection.module.css'

const FeatureDetailsDialog = lazy(() =>
  import('./FeatureDetailsDialog').then(({ FeatureDetailsDialog }) => ({
    default: FeatureDetailsDialog,
  }))
)

const categories = [
  ['skill', 'settings.featureSkills'],
  ['tool', 'settings.featureTools'],
  ['extension', 'settings.featureExtensions'],
] as const

const cx = StyleUtils.bindCx(styles)

/** 确认与入口共用当前目录的可卸载条件，不让旧展示快照保留操作资格。 */
function isRemovableFeature(feature: DesktopFeature): boolean {
  return (
    !feature.fileSkill &&
    feature.installed &&
    !(feature.delivery ? feature.delivery === 'builtin' : feature.builtin)
  )
}

function hasUpdate(feature: DesktopFeature): boolean {
  return !!(
    feature.installed &&
    feature.distributionId &&
    feature.availableVersion &&
    feature.availableVersion !== feature.version
  )
}

const statuses = [
  { id: 'all', label: 'settings.featureAllStatuses', matches: () => true },
  {
    id: 'installed',
    label: 'settings.featureInstalled',
    matches: isFeatureInstalled,
  },
  {
    id: 'not-installed',
    label: 'settings.featureNotInstalled',
    matches: (feature: DesktopFeature) => !isFeatureInstalled(feature),
  },
  {
    id: 'pending',
    label: 'settings.featurePending',
    matches: (feature: DesktopFeature) => !!feature.diagnostics.length || hasUpdate(feature),
  },
] as const

/** 能力目录展示用途，整卡打开当前版本详情，管理按钮保持独立操作。 */
export function FeatureSettingsSection(): ReactElement {
  const { t, locale } = useI18n()
  const statusId = useId()
  const anchor = useTourStore((state) => getTourCurrentStep(state)?.anchorId)
  // 搜索或分组可能隐藏下一张引导卡片，离开卡片后还原原来的筛选。
  const guidingCard = anchor === 'feature-people' || anchor === 'feature-computer'
  const [search, setQuery] = useState('')
  const query = guidingCard ? '' : search
  const [selectedCategory, setCategory] = useState<(typeof categories)[number][0] | 'all'>('all')
  const category = guidingCard ? 'all' : selectedCategory
  const [selectedFilter, setFilter] = useState<(typeof statuses)[number]['id']>('all')
  const filter = guidingCard ? 'all' : selectedFilter
  const [referenceId, setReferenceId] = useState<Nullable<string>>(null)
  const referenceButton = useRef<HTMLButtonElement>(null)
  const model = useFeatureSettings((id) => {
    setFilter('all')
    setCategory('all')
    setQuery('')
    setReferenceId(id)
  })
  const { progressById } = model
  useEffect(() => {
    if (referenceId) {
      referenceButton.current?.focus()
      setReferenceId(null)
    }
  }, [referenceId])
  const status = statuses.find((item) => item.id === filter)!
  const normalized = query.trim().toLocaleLowerCase(locale)
  const matches = model.features.filter((feature) =>
    [
      feature.text.name,
      feature.text.description,
      feature.id,
      featureSource(feature, t),
      ...(feature.toolDependencies ?? []),
      feature.version,
    ]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(normalized)
  )
  const filtered = matches.filter(status.matches)
  const sections = categories.map(([kind, label]) => ({
    kind,
    label,
    items: filtered.filter((feature) => (feature.category ?? 'skill') === kind),
  }))
  const visible = sections.filter(
    ({ kind, items }) => items.length && (category === 'all' || category === kind)
  )
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const selected = model.features.find((feature) => feature.id === selectedId)
  const [removalId, setRemovalId] = useState<Nullable<string>>(null)
  const removal = toNullable(
    model.features.find((feature) => feature.id === removalId && isRemovableFeature(feature))
  )
  useEffect(() => {
    if (removalId && !removal) setRemovalId(null)
  }, [removal, removalId])
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null)
  }, [selected, selectedId])
  return (
    <SettingsSection
      className={cx('section')}
      title={t('settings.tabFeatures')}
      description={t('settings.featuresDescription')}
      titleAddon={
        model.activeRequestId ? (
          <Button size="sm" variant="outline" onClick={() => void model.cancel()}>
            {t('common.cancel')}
          </Button>
        ) : (
          <FeatureImportControls
            busy={model.busy}
            onDirectory={model.importDirectory}
            onFile={model.importFile}
          />
        )
      }
    >
      {model.installation && !model.installation.distributionId && (
        <SettingsStatus>{t('settings.featureImporting')}</SettingsStatus>
      )}
      {model.failed && (
        <div role="alert">
          <Button size="sm" variant="outline" onClick={() => void model.refresh()}>
            {t('settings.featureRetry')}
          </Button>
        </div>
      )}
      {model.loading && <SettingsStatus>{t('settings.featuresLoading')}</SettingsStatus>}
      {!!model.features.length && (
        <div className={cx('toolbar')} data-tour-id="feature-filters">
          <div className={cx('filters')} role="group" aria-label={t('settings.tabFeatures')}>
            {[
              { kind: 'all', label: 'settings.featureAll', items: filtered } as const,
              ...sections,
            ].map(({ kind, label, items }) => (
              <button
                key={kind}
                type="button"
                aria-pressed={kind === category}
                onClick={() => setCategory(kind)}
              >
                {t(label)}
                <span>{items.length}</span>
              </button>
            ))}
          </div>
          <div className={cx('refine')}>
            <label className={cx('statusLabel')} htmlFor={statusId}>
              {t('settings.featureStatusFilter')}
            </label>
            <Select
              size="sm"
              id={statusId}
              value={filter}
              onChange={setFilter}
              options={statuses.map(({ id, label }) => ({ value: id, label: t(label) }))}
            />
            <SearchField
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('settings.featureSearch')}
              aria-label={t('settings.featureSearch')}
            />
          </div>
        </div>
      )}
      {!model.loading && !model.failed && !visible.length && (
        <div className={cx('empty')} role="status">
          <p>{t(model.features.length ? 'settings.featureNoResults' : 'settings.featuresEmpty')}</p>
          {!!model.features.length && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery('')
                setFilter('all')
                setCategory('all')
              }}
            >
              {t('settings.featureReset')}
            </Button>
          )}
        </div>
      )}
      {Array.from(progressById.values())
        .filter((entry) => !model.features.some(({ id }) => id === entry.featureId))
        .map((entry) => (
          <div key={entry.featureId}>
            <strong>{entry.featureId}</strong>
            <FeatureInstallProgress name={entry.featureId} progress={entry} />
          </div>
        ))}
      {visible.map(({ kind, label, items }) => {
        return (
          <section key={kind} data-feature-kind={kind} aria-label={t(label)}>
            {category === 'all' && (
              <h3 className={cx('category')}>
                {t(label)} <span>{items.length}</span>
              </h3>
            )}
            <div className={cx('catalog')}>
              {items.map((feature) => {
                const progress = progressById.get(feature.id)
                const downloadId =
                  progress?.phase === 'downloading' || progress?.phase === 'paused'
                    ? progress.requestId
                    : undefined
                const installing =
                  !!progress ||
                  (!!feature.distributionId &&
                    model.installation?.distributionId === feature.distributionId)
                return (
                  <article key={feature.id} data-plugin-id={feature.id} className={cx('card')}>
                    <header className={cx('heading')}>
                      <FeatureIcon feature={feature} />
                      <div className={cx('identity')}>
                        <h3>{feature.text.name}</h3>
                        <span>
                          {featureSource(feature, t)}
                          {feature.version && ` · ${feature.version}`}
                        </span>
                      </div>
                      <ArrowUpRightIcon size={15} className={cx('arrow')} aria-hidden="true" />
                    </header>
                    <p className={cx('summary')}>{feature.text.description}</p>
                    <button
                      type="button"
                      ref={feature.id === referenceId ? referenceButton : undefined}
                      className={cx('cardAction')}
                      title={feature.text.name}
                      aria-label={t('settings.featureViewDetails', { name: feature.text.name })}
                      aria-haspopup="dialog"
                      onClick={() => setSelectedId(feature.id)}
                    />
                    {progress && (
                      <FeatureInstallProgress name={feature.text.name} progress={progress} />
                    )}
                    <footer className={cx('footer')}>
                      <div className={cx('status')}>
                        {isFeatureInstalled(feature) ? (
                          <span>
                            <CheckCircleIcon size={14} weight="fill" />
                            {t('settings.featureInstalled')}
                          </span>
                        ) : (
                          <span>{t('settings.featureNotInstalled')}</span>
                        )}
                        {!!feature.diagnostics.length ? (
                          <span className={cx('warning')}>
                            <WarningCircleIcon size={14} weight="fill" />
                            {t('settings.featureNeedsConfiguration')}
                          </span>
                        ) : hasUpdate(feature) ? (
                          <span>
                            {t('settings.featureUpdateReady', {
                              version: feature.availableVersion!,
                            })}
                          </span>
                        ) : null}
                      </div>
                      {feature.localTool && !feature.localTool.available && (
                        <FeatureTransferButton
                          action="download"
                          name={feature.text.name}
                          disabled={false}
                          onClick={() =>
                            window.open(feature.localTool!.url, '_blank', 'noopener,noreferrer')
                          }
                        />
                      )}
                      {!feature.localTool &&
                        feature.installed &&
                        (feature.generation || feature.builtin) && (
                          <FeatureTransferButton
                            action="export"
                            name={feature.text.name}
                            disabled={model.busy || installing}
                            onClick={() =>
                              void model.exportFeature({
                                id: feature.id,
                                generation: feature.generation,
                              })
                            }
                          />
                        )}
                      {isFeatureInstalled(feature) &&
                        feature.installed &&
                        feature.enabled !== undefined && (
                          <Switch
                            className={cx('switchControl')}
                            aria-label={t('settings.featureEnabled', { name: feature.text.name })}
                            checked={feature.enabled !== false}
                            disabled={model.busy || installing}
                            onCheckedChange={(enabled) =>
                              void model.setEnabled(feature.id, enabled)
                            }
                          />
                        )}
                      {isRemovableFeature(feature) && (
                        <Button
                          className={cx('cardControl')}
                          size="sm"
                          variant="ghost"
                          disabled={model.busy || installing}
                          onClick={() => setRemovalId(feature.id)}
                        >
                          {t('settings.featureRemove')}
                        </Button>
                      )}
                      {downloadId ? (
                        <FeatureTransferButton
                          action={progress?.phase === 'paused' ? 'resume' : 'pause'}
                          name={feature.text.name}
                          disabled={false}
                          onClick={() =>
                            void model.setDownloadPaused(downloadId, progress?.phase !== 'paused')
                          }
                        />
                      ) : (
                        feature.distributionId &&
                        (!feature.installed || hasUpdate(feature)) && (
                          <FeatureTransferButton
                            action={feature.installed ? 'update' : 'install'}
                            name={feature.text.name}
                            disabled={model.busy || installing}
                            pending={installing ? (progress?.phase ?? 'installing') : undefined}
                            onClick={() =>
                              void model.install({ distributionId: feature.distributionId })
                            }
                          />
                        )
                      )}
                    </footer>
                  </article>
                )
              })}
            </div>
          </section>
        )
      })}
      {selected && (
        <Suspense fallback={null}>
          <FeatureDetailsDialog
            key={`${selected.id}:${selected.generation}`}
            feature={selected}
            onClose={() => setSelectedId(null)}
          />
        </Suspense>
      )}
      <SettingsPanelDialog
        open={!!removal}
        onOpenChange={(open) => {
          if (!open) setRemovalId(null)
        }}
        title={t('settings.featureRemove')}
        description={t('settings.featureRemoveHint', { name: removal?.text.name ?? '' })}
        size="md"
        chroming="soft"
        footer={
          <>
            <Button size="sm" variant="outline" onClick={() => setRemovalId(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              disabled={model.busy}
              onClick={() => {
                if (removal) {
                  const id = removal.id
                  void model.remove(id).then((removed) => {
                    if (removed) setRemovalId((current) => (current === id ? null : current))
                  })
                }
              }}
            >
              {t('settings.featureRemove')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>
    </SettingsSection>
  )
}
