import { useEffect } from 'react'
import { useLatest } from 'ahooks'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import type { AppConfigIssue } from '@/hooks/app/provider/appContext.shared'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

function useConfigIssueNotice(issue: Nullable<AppConfigIssue>): void {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
  useEffect(() => {
    if (!issue) return
    messageLatest.current.error({
      title: tLatest.current(
        issue.operation === 'load' ? 'settings.configLoadFailed' : 'settings.configSaveFailed'
      ),
      description: translateAppErrorMessage(localeLatest.current, issue.error),
    })
  }, [issue, localeLatest, messageLatest, tLatest])
}

/** 配置错误通知的订阅所有者，挂载在已有消息与翻译 Provider 之下。 */
export function AppConfigErrorNotice(): null {
  const { modelProvider, browser } = useAppConfig()
  useConfigIssueNotice(modelProvider.issue)
  useConfigIssueNotice(browser.issue)
  return null
}
