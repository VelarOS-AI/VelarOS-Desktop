import { useState } from 'react'
import { useMemoizedFn } from 'ahooks'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'

type ProductAnalyticsNoticeDecision = 'allowed' | 'declined'

interface UseProductAnalyticsNoticeReturn {
  open: boolean
  pending: boolean
  resolve: (decision: ProductAnalyticsNoticeDecision) => Promise<void>
}

/**
 * 产品数据采集的首次告知：开着采集且要求告知、用户还没表态时弹出；
 * 表态结果写回高级运行时配置，写入失败时允许再点一次。
 */
export function useProductAnalyticsNotice(): UseProductAnalyticsNoticeReturn {
  const { config, setConfig } = useAppConfig().advancedRuntime
  const [pending, setPending] = useState(false)
  const open =
    !!config &&
    config.productAnalyticsEnabled &&
    config.productAnalyticsNoticeRequired &&
    !config.productAnalyticsNoticeResolved

  const resolve = useMemoizedFn(async (decision: ProductAnalyticsNoticeDecision): Promise<void> => {
    if (pending || !config) return
    setPending(true)
    const result = await setConfig({
      productAnalyticsEnabled: decision === 'allowed',
      productAnalyticsNoticeRequired: false,
      productAnalyticsNoticeResolved: true,
      productAnalyticsConsentDecision: decision,
      productAnalyticsConsentReceiptRecorded: false,
    })
    if (!result.ok) setPending(false)
  })

  return { open, pending, resolve }
}
