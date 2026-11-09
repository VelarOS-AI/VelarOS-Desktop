import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { DesktopFeature } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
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

import { useFeatureSettings } from './useFeatureSettings'

/** 确认与入口共用当前目录的可卸载条件，不让旧展示快照保留操作资格。 */
function isRemovableFeature(feature: DesktopFeature): boolean {
  return feature.installed && !feature.builtin
}

/** 能力目录直接说明用途，安装来源和内部 Skill 无需用户分别管理。 */
export function FeatureSettingsSection(): ReactElement {
  const { t } = useI18n()
  const model = useFeatureSettings()
  const [removalId, setRemovalId] = useState<Nullable<string>>(null)
  const removal = toNullable(
    model.features.find((feature) => feature.id === removalId && isRemovableFeature(feature))
  )
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (removalId && !removal) setRemovalId(null)
  }, [removal, removalId])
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
            <Button size="sm" disabled={model.busy} onClick={() => fileInput.current?.click()}>
              {t('settings.featureImport')}
            </Button>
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
        <SettingsCard key={feature.id}>
          <SettingsRow
            title={`${feature.name} · ${feature.version}`}
            description={feature.description}
            action={
              feature.builtin && (
                <SettingsStatus tone="info">{t('settings.featureOfficial')}</SettingsStatus>
              )
            }
          >
            {feature.installed && (
              <Switch
                checked={feature.enabled}
                disabled={model.busy}
                onCheckedChange={(enabled) => void model.enable(feature.id, enabled)}
                aria-label={t('settings.featureEnabled')}
              />
            )}
            {isRemovableFeature(feature) && (
              <Button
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
                  size="sm"
                  disabled={model.busy}
                  onClick={() => void model.install({ distributionId: feature.distributionId })}
                >
                  {t('settings.featureUpdate')}
                </Button>
              )}
          </SettingsRow>
          {feature.diagnostics.map((message) => (
            <SettingsRow
              key={message}
              title={t('settings.featureNeedsConfiguration')}
              description={message}
            />
          ))}
        </SettingsCard>
      ))}
      <SettingsPanelDialog
        open={!!removal}
        onOpenChange={(open) => {
          if (!open && !model.busy) setRemovalId(null)
        }}
        title={t('settings.featureRemove')}
        description={t('settings.featureRemoveHint', { name: removal?.name ?? '' })}
        size="md"
        chroming="soft"
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={model.busy}
              onClick={() => setRemovalId(null)}
            >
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
