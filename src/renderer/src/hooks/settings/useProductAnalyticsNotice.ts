import { useState } from 'react'
import { useMemoizedFn } from 'ahooks'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'

type ProductAnalyticsNoticeDecision = 'allowed' | 'declined'

interface UseProductAnalyticsNoticeReturn {
  open: boolean
  pending: boolean
  dismiss: () => void
  resolve: (decision: ProductAnalyticsNoticeDecision) => Promise<void>
}

/**
 * 产品数据采集的首次告知：开着采集且要求告知、用户还没表态时弹出；
 * 关闭只影响本次展示，不修改授权；表态结果仍由配置保存回执决定。
 */
export function useProductAnalyticsNotice(): UseProductAnalyticsNoticeReturn {
  const { config, setConfig } = useAppConfig().advancedRuntime
  const [pending, setPending] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const open =
    !dismissed &&
    !!config &&
    config.productAnalyticsEnabled &&
    config.productAnalyticsNoticeRequired &&
    !config.productAnalyticsNoticeResolved

  const resolve = useMemoizedFn(async (decision: ProductAnalyticsNoticeDecision): Promise<void> => {
    if (pending || !config) return
    setPending(true)
    await setConfig({
      productAnalyticsEnabled: decision === 'allowed',
      productAnalyticsNoticeRequired: false,
      productAnalyticsNoticeResolved: true,
      productAnalyticsConsentDecision: decision,
      productAnalyticsConsentReceiptRecorded: false,
    })
    setPending(false)
  })

  return { open, pending, resolve, dismiss: () => setDismissed(true) }
}
