import { type ReactElement, useEffect, useRef, useState } from 'react'
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { FolderPlusIcon } from '@phosphor-icons/react/dist/csr/FolderPlus'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/csr/UploadSimple'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight'
import type { DesktopFeature } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { SettingsSection, SettingsStatus } from '@velaros-ai/ui/product/layout/Settings'
import { toNullable } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'
import { resolveDroppedFilePath } from '@/ipc'

import { FeatureIcon, featureSource } from './FeatureIcon'
import { FeatureDetailsDialog } from './FeatureDetailsDialog'
import { useFeatureSettings } from './useFeatureSettings'

import styles from '@/styles/features/FeatureSettingsSection.module.css'

const cx = StyleUtils.bindCx(styles)

/** 确认与入口共用当前目录的可卸载条件，不让旧展示快照保留操作资格。 */
function isRemovableFeature(feature: DesktopFeature): boolean {
  return feature.installed && !feature.builtin
}

function hasUpdate(feature: DesktopFeature): boolean {
  return !!(
    feature.installed &&
    feature.distributionId &&
    feature.availableVersion &&
    feature.availableVersion !== feature.version
  )
}

const groups = [
  { id: 'all', label: 'settings.featureAll', matches: () => true },
  {
    id: 'installed',
    label: 'settings.featureInstalled',
    matches: (feature: DesktopFeature) => feature.installed,
  },
  {
    id: 'available',
    label: 'settings.featureAvailable',
    matches: (feature: DesktopFeature) => !feature.installed,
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
  const model = useFeatureSettings()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<(typeof groups)[number]['id']>('all')
  const group = groups.find((item) => item.id === filter)!
  const normalized = query.trim().toLocaleLowerCase(locale)
  const matches = model.features.filter((feature) =>
    [feature.name, feature.description, feature.id, featureSource(feature, t), feature.version]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(normalized)
  )
  const visible = matches.filter(group.matches)
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const selected = model.features.find((feature) => feature.id === selectedId)
  const [removalId, setRemovalId] = useState<Nullable<string>>(null)
  const removal = toNullable(
    model.features.find((feature) => feature.id === removalId && isRemovableFeature(feature))
  )
  const fileInput = useRef<HTMLInputElement>(null)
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
        <>
          {model.installation ? (
            <Button size="sm" variant="outline" onClick={() => void model.cancel()}>
              {t('common.cancel')}
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={model.busy}
                onClick={() => void model.importCodex()}
              >
                <FolderPlusIcon size={16} aria-hidden="true" />
                {t('settings.featureImportCodex')}
              </Button>
              <Button size="sm" disabled={model.busy} onClick={() => fileInput.current?.click()}>
                <UploadSimpleIcon size={16} aria-hidden="true" />
                {t('settings.featureImport')}
              </Button>
            </>
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".md,.zip,.skill"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              if (file) void model.install({ path: resolveDroppedFilePath(file) })
              event.currentTarget.value = ''
            }}
          />
        </>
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
        <div className={cx('toolbar')}>
          <div className={cx('filters')} role="group" aria-label={t('settings.tabFeatures')}>
            {groups.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === filter}
                onClick={() => setFilter(item.id)}
              >
                {t(item.label)}
                <span>{matches.filter(item.matches).length}</span>
              </button>
            ))}
          </div>
          <SearchField
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('settings.featureSearch')}
            aria-label={t('settings.featureSearch')}
          />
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
              }}
            >
              {t('settings.featureReset')}
            </Button>
          )}
        </div>
      )}
      <div className={cx('catalog')}>
        {visible.map((feature) => {
          const installing =
            !!feature.distributionId &&
            model.installation?.distributionId === feature.distributionId
          return (
            <article key={feature.id} className={cx('card')}>
              <header className={cx('heading')}>
                <FeatureIcon feature={feature} />
                <div className={cx('identity')}>
                  <h3>{feature.name}</h3>
                  <span>
                    {featureSource(feature, t)} · {feature.version}
                  </span>
                </div>
                <ArrowUpRightIcon size={15} className={cx('arrow')} aria-hidden="true" />
              </header>
              <p className={cx('summary')}>{feature.description}</p>
              <button
                type="button"
                className={cx('cardAction')}
                title={feature.name}
                aria-label={t('settings.featureViewDetails', { name: feature.name })}
                aria-haspopup="dialog"
                onClick={() => setSelectedId(feature.id)}
              />
              <footer className={cx('footer')}>
                <div className={cx('status')}>
                  {!!feature.diagnostics.length ? (
                    <span className={cx('warning')}>
                      <WarningCircleIcon size={14} weight="fill" />
                      {t('settings.featureNeedsConfiguration')}
                    </span>
                  ) : hasUpdate(feature) ? (
                    <span>
                      {t('settings.featureUpdateReady', { version: feature.availableVersion! })}
                    </span>
                  ) : feature.installed ? (
                    <span>
                      <CheckCircleIcon size={14} weight="fill" />
                      {t('settings.featureInstalled')}
                    </span>
                  ) : (
                    <span>{t('settings.featureAvailable')}</span>
                  )}
                </div>
                {feature.builtin && (
                  <span className={cx('preview')}>{t('settings.featurePreview')}</span>
                )}
                {isRemovableFeature(feature) && (
                  <Button
                    className={cx('cardControl')}
                    size="sm"
                    variant="ghost"
                    disabled={model.busy}
                    onClick={() => setRemovalId(feature.id)}
                  >
                    {t('settings.featureRemove')}
                  </Button>
                )}
                {feature.distributionId && (!feature.installed || hasUpdate(feature)) && (
                  <Button
                    className={cx('cardControl')}
                    size="sm"
                    disabled={model.busy}
                    aria-busy={installing}
                    onClick={() => void model.install({ distributionId: feature.distributionId })}
                  >
                    {installing && (
                      <SpinnerGapIcon size={14} className={cx('spinner')} aria-hidden="true" />
                    )}
                    {t(
                      installing
                        ? 'settings.featureInstalling'
                        : feature.installed
                          ? 'settings.featureUpdate'
                          : 'settings.featureInstall'
                    )}
                  </Button>
                )}
              </footer>
            </article>
          )
        })}
      </div>
      {selected && (
        <FeatureDetailsDialog
          key={`${selected.id}:${selected.generation}`}
          feature={selected}
          onClose={() => setSelectedId(null)}
        />
      )}
      <SettingsPanelDialog
        open={!!removal}
        onOpenChange={(open) => {
          if (!open) setRemovalId(null)
        }}
        title={t('settings.featureRemove')}
        description={t('settings.featureRemoveHint', { name: removal?.name ?? '' })}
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
