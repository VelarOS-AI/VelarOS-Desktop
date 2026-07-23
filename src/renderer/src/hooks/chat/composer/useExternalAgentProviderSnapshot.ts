import { useEffect, useState } from 'react'

import { toNullable } from '@velaros/core'
import type {
  ExternalAgentBridgeStatus,
  WebConversationProviderSnapshot,
} from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

/** 事件驱动读取网页桥权威状态，不根据模型流空闲时间猜测连接或排队状态。 */
export function useExternalAgentBridgeStatus(
  sessionId: string,
  enabled = true
): Nullable<ExternalAgentBridgeStatus> {
  const [status, setStatus] = useState<Nullable<ExternalAgentBridgeStatus>>(null)

  const refresh = useMemoizedFn(async (): Promise<void> => {
    const result = await rendererIpc.chat.externalAgent.getExternalAgentBridgeStatus({ sessionId })
    if (result.ok) setStatus(result.data)
  })

  useEffect(() => {
    if (!enabled) {
      setStatus(null)
      return
    }
    void refresh()
    return rendererIpc.chat.externalAgent.onExternalAgentBridgeEvent((event) => {
      if (
        event.type === 'status-changed' &&
        (event.scope === 'device' || event.sessionId === sessionId)
      )
        void refresh()
    })
  }, [enabled, refresh, sessionId])

  return status
}

/** 事件驱动读取网页扩展归一化模型目录，不让 renderer 感知具体网页厂商协议。 */
export function useWebConversationProviderSnapshot(
  sessionId: string,
  enabled = true
): Nullable<WebConversationProviderSnapshot> {
  return toNullable(
    useExternalAgentBridgeStatus(sessionId, enabled)?.binding?.providerSnapshot
  )
}
