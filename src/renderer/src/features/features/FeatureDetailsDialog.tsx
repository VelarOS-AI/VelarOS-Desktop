// 能力详情展示产品信息与当前安装版本的完整说明。
import type { DesktopFeature } from '@velaros/ipc'
import type { ReactElement } from 'react'
import { Streamdown } from 'streamdown'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { SettingsStatus } from '@velaros-ai/ui/product/layout/Settings'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { useFeatureInstructions } from './useFeatureInstructions'

import styles from '@/styles/features/FeatureSettingsSection.module.css'

const cx = StyleUtils.bindCx(styles)

export function FeatureDetailsDialog({
  feature,
  onClose,
}: {
  feature: DesktopFeature
  onClose(): void
}): ReactElement {
  const { t, locale } = useI18n()
  const { state, retry } = useFeatureInstructions(feature)
  return (
    <SettingsPanelDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={feature.name}
      titleAddon={
        feature.builtin && (
          <SettingsStatus tone="info">{t('settings.featureOfficial')}</SettingsStatus>
        )
      }
      description={feature.description}
      size="lg"
      chroming="soft"
    >
      <div className={cx('details')}>
        <dl className={cx('metadata')}>
          <div>
            <dt>{t('settings.featureVersion')}</dt>
            <dd>{feature.version}</dd>
          </div>
          <div>
            <dt>{t('settings.featureStatus')}</dt>
            <dd>
              {t(feature.installed ? 'settings.featureInstalled' : 'settings.featureNotInstalled')}
            </dd>
          </div>
        </dl>
        {!!feature.prompt && (
          <section>
            <h3>{t('settings.featureSuggestedTask')}</h3>
            <p className={cx('prompt')}>{feature.prompt}</p>
          </section>
        )}
        {!!feature.toolDependencies.length && (
          <section>
            <h3>{t('settings.featureToolDependencies')}</h3>
            <ul>
              {feature.toolDependencies.map((dependency) => (
                <li key={dependency}>{dependency}</li>
              ))}
            </ul>
          </section>
        )}
        {!!feature.diagnostics.length && (
          <section>
            <h3>{t('settings.featureNeedsConfiguration')}</h3>
            {feature.diagnostics.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </section>
        )}
        <section>
          <h3>{t('settings.featureInstructions')}</h3>
          {state.status === 'loading' && (
            <p role="status">{t('settings.featureInstructionsLoading')}</p>
          )}
          {state.status === 'failed' && (
            <div role="alert">
              <p>{t('settings.featureInstructionsFailed')}</p>
              <p>{translateAppErrorMessage(locale, state.error)}</p>
              <Button size="sm" variant="outline" onClick={retry}>
                {t('settings.featureInstructionsRetry')}
              </Button>
            </div>
          )}
          {state.status === 'ready' &&
            (state.instructions ? (
              <Streamdown mode="static" controls={false} className={cx('instructions')}>
                {state.instructions}
              </Streamdown>
            ) : (
              <p>
                {t(
                  feature.installed
                    ? 'settings.featureInstructionsEmpty'
                    : 'settings.featureInstructionsAfterInstall'
                )}
              </p>
            ))}
        </section>
      </div>
    </SettingsPanelDialog>
  )
}
