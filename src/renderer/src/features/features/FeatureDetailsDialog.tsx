// 能力详情展示产品信息与当前安装版本的完整说明。
import { lazy, type ReactElement, Suspense, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { QuotesIcon } from '@phosphor-icons/react/dist/csr/Quotes'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'
import { Streamdown } from 'streamdown'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { CopyButton } from '@velaros-ai/ui/product/buttons/CopyButton'

import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import { SettingsDetailDialog } from '@/components/settings/SettingsDetailDialog'
import type { MessageKey } from '@/i18n/messages/index'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { DesktopFeatureIds } from './featureAvailability'
import { FeatureIcon, featureSource } from './FeatureIcon'
import { useFeatureInstructions } from './useFeatureInstructions'
import type { LocalizedDesktopFeature } from './useLocalizedFeatureCatalog'

import styles from '@/styles/features/FeatureSettingsSection.module.css'

const cx = StyleUtils.bindCx(styles)

const taskExamples = new Map<string, readonly MessageKey[]>([
  [
    '@velaros-ai/skill-computeruse',
    ['settings.featureComputerFind', 'settings.featureComputerRead'],
  ],
  ['@velaros-ai/skill-office', ['settings.featureOfficeReport', 'settings.featureOfficeSlides']],
  ['@velaros-ai/skill-project', ['settings.featureProjectTour', 'settings.featureProjectReview']],
  [
    '@velaros-ai/skill-problem-feedback',
    ['settings.featureFeedbackIssue', 'settings.featureFeedbackReport'],
  ],
  [DesktopFeatureIds.toolSetup, ['settings.featureToolSetupTask']],
  ['visualization', ['settings.featureVisualFlow', 'settings.featureVisualChart']],
])

const PublicApiSettings = lazy(() => import('./PublicApiSettings'))

function PublicApiAccess({ enabled }: { enabled: boolean }): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return open ? (
    <Suspense fallback={null}>
      <PublicApiSettings enabled={enabled} />
    </Suspense>
  ) : (
    <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
      {t('publicApi.manage')}
    </Button>
  )
}

/** 退出、切号或停用时撤掉整棵授权表单，旧请求只能写回已卸载的实例。 */
function AccountPublicApiAccess({ enabled }: { enabled: boolean }): ReactElement {
  const { state } = useCloudAccount()
  const account =
    state.status === 'ready' ? [state.snapshot.account.id, state.isPreview] : state.status
  return <PublicApiAccess key={JSON.stringify([account, enabled])} enabled={enabled} />
}

export function FeatureDetailsDialog({
  feature,
  onClose,
}: {
  feature: LocalizedDesktopFeature
  onClose(): void
}): ReactElement {
  const { t, locale } = useI18n()
  const { state, retry } = useFeatureInstructions(feature)
  const examples = feature.builtin ? taskExamples.get(feature.id) : undefined
  const tasks = examples?.map((key) => t(key)) ?? (feature.prompt ? [feature.prompt] : [])
  return (
    <SettingsDetailDialog
      icon={<FeatureIcon feature={feature} />}
      title={feature.text.name}
      metadata={`${featureSource(feature, t)} · ${feature.version}`}
      onClose={onClose}
    >
      <div className={cx('details')}>
        <p>{feature.text.description}</p>
        {feature.id === DesktopFeatureIds.mcpServer && feature.builtin && feature.installed && (
          <AccountPublicApiAccess enabled={feature.enabled === true} />
        )}

        {!!tasks.length && (
          <section>
            <h3>{t('settings.featureSuggestedTask')}</h3>
            <ul className={cx('examples')}>
              {tasks.map((task) => (
                <li key={task}>
                  <QuotesIcon size={18} weight="fill" aria-hidden="true" />
                  <p>{task}</p>
                  <CopyButton
                    value={task}
                    label={t('settings.featureCopyTask')}
                    copiedLabel={t('settings.featureTaskCopied')}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!feature.diagnostics.length && (
          <section className={cx('diagnostics')}>
            <h3>
              <WarningCircleIcon size={16} weight="fill" aria-hidden="true" />
              {t('settings.featureNeedsConfiguration')}
            </h3>
            {feature.diagnostics.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </section>
        )}
        {!!feature.toolDependencies.length && (
          <section>
            <h3>{t('settings.featureToolDependencies')}</h3>
            <ul className={cx('tools')}>
              {feature.toolDependencies.map((dependency) => (
                <li key={dependency}>{dependency}</li>
              ))}
            </ul>
          </section>
        )}
        <section>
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
              <details className={cx('guide')} open={!tasks.length}>
                <summary>
                  <CaretRightIcon size={14} aria-hidden="true" />
                  {t('settings.featureFullInstructions')}
                </summary>
                <Streamdown mode="static" controls={false} className={cx('instructions')}>
                  {state.instructions}
                </Streamdown>
              </details>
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
        <div className={cx('featureId')}>
          <span>{t('settings.featureId')}</span>
          <code>{feature.id}</code>
        </div>
      </div>
    </SettingsDetailDialog>
  )
}
