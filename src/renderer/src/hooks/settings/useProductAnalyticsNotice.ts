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
 * 关闭时持久保存已读并停用采集，不代替用户提交授权决定。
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

  const resolve = useMemoizedFn(
    async (decision: ProductAnalyticsNoticeDecision | 'unresolved'): Promise<void> => {
      if (pending || !config) return
      setPending(true)
      try {
        await setConfig({
          productAnalyticsEnabled: decision === 'allowed',
          productAnalyticsNoticeRequired: false,
          productAnalyticsNoticeResolved: true,
          productAnalyticsConsentDecision: decision,
          productAnalyticsConsentReceiptRecorded: false,
        })
      } finally {
        setPending(false)
      }
    }
  )

  return {
    open,
    pending,
    resolve,
    dismiss: () => {
      setDismissed(true)
      void resolve('unresolved')
    },
  }
}
