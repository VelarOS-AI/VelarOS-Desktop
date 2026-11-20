import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SettingsStatus } from '@velaros-ai/ui/product/layout/Settings'

import type { AppConfigDomainStatus } from '@/hooks/app/provider/appContext.shared'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

/** 各设置分区显示同一配置域的读写状态，不另存错误或加载副本。 */
export function AppConfigStatus({
  status,
  showSaving = true,
}: {
  status: AppConfigDomainStatus
  showSaving?: boolean
}): ReactElement {
  const { t, locale } = useI18n()
  return (
    <>
      {(status.isLoading || (showSaving && status.isSaving)) && (
        <SettingsStatus>{t(status.isSaving ? 'common.saving' : 'common.loading')}</SettingsStatus>
      )}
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
