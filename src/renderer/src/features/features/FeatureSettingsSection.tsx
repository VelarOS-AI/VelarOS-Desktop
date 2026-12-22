import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { DesktopFeature } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'
import { isEmpty, toNullable } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'
import { resolveDroppedFilePath } from '@/ipc'

import { FeatureDetailsDialog } from './FeatureDetailsDialog'
import { useFeatureSettings } from './useFeatureSettings'

import styles from '@/styles/features/FeatureSettingsSection.module.css'

const cx = StyleUtils.bindCx(styles)

/** 确认与入口共用当前目录的可卸载条件，不让旧展示快照保留操作资格。 */
function isRemovableFeature(feature: DesktopFeature): boolean {
  return feature.installed && !feature.builtin
}

/** 能力目录展示用途，整卡打开当前版本详情，管理按钮保持独立操作。 */
export function FeatureSettingsSection(): ReactElement {
  const { t } = useI18n()
  const model = useFeatureSettings()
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
                {t('settings.featureImportCodex')}
              </Button>
              <Button size="sm" disabled={model.busy} onClick={() => fileInput.current?.click()}>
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
      {model.installation && <SettingsStatus>{t('settings.featureInstalling')}</SettingsStatus>}
      {model.loading && <SettingsStatus>{t('settings.featuresLoading')}</SettingsStatus>}
      {!model.loading && isEmpty(model.features) && (
        <SettingsCard>
          <SettingsRow title={t('settings.featuresEmpty')} />
        </SettingsCard>
      )}
      {model.features.map((feature) => (
        <SettingsCard key={feature.id} className={cx('card')}>
          <SettingsRow
            title={`${feature.name} · ${feature.version}`}
            description={feature.description}
            action={
              feature.builtin && (
                <SettingsStatus tone="info">{t('settings.featureOfficial')}</SettingsStatus>
              )
            }
          >
            {isRemovableFeature(feature) && (
              <Button
                className={cx('cardControl')}
                size="sm"
                variant="outline"
                disabled={model.busy}
                onClick={() => setRemovalId(feature.id)}
              >
                {t('settings.featureRemove')}
              </Button>
            )}
            {!feature.installed && feature.distributionId && (
              <Button
                className={cx('cardControl')}
                size="sm"
                disabled={model.busy}
                onClick={() => void model.install({ distributionId: feature.distributionId })}
              >
                {t('settings.featureInstall')}
              </Button>
            )}
            {feature.installed &&
              feature.distributionId &&
              feature.availableVersion &&
              feature.availableVersion !== feature.version && (
                <Button
                  className={cx('cardControl')}
                  size="sm"
                  disabled={model.busy}
                  onClick={() => void model.install({ distributionId: feature.distributionId })}
                >
                  {t('settings.featureUpdate')}
                </Button>
              )}
          </SettingsRow>
          <button
            type="button"
            className={cx('cardAction')}
            aria-label={t('settings.featureViewDetails', { name: feature.name })}
            aria-haspopup="dialog"
            onClick={() => setSelectedId(feature.id)}
          />
          {feature.diagnostics.map((message) => (
            <SettingsRow
              key={message}
              title={t('settings.featureNeedsConfiguration')}
              description={message}
            />
          ))}
        </SettingsCard>
      ))}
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
