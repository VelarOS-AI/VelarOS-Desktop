import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SettingsStatus } from '@velaros-ai/ui/product/layout/Settings'

import type { AppConfigDomainStatus } from '@/hooks/app/provider/appContext.shared'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

/** 设置自动保存时保持布局稳定，保留加载状态和失败后的刷新入口。 */
export function AppConfigStatus({ status }: { status: AppConfigDomainStatus }): ReactElement {
  const { t, locale } = useI18n()
  return (
    <>
      {status.isLoading && <SettingsStatus>{t('common.loading')}</SettingsStatus>}
      {status.issue && (
        <>
          <SettingsStatus tone="danger">
            {translateAppErrorMessage(locale, status.issue.error)}
          </SettingsStatus>
          <Button
            size="sm"
            variant="ghost"
            disabled={status.isLoading}
            onClick={() => void status.refresh()}
          >
            {t('common.refresh')}
          </Button>
        </>
      )}
    </>
  )
}
