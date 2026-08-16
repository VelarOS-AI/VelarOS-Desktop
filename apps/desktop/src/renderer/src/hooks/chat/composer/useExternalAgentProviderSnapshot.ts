import { useEffect, useState } from 'react'

import type { ExternalAgentBridgeStatus } from '@velaros/ipc'

import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

/**
 * 事件驱动读取网页桥权威状态，不根据模型流空闲时间猜测连接或排队状态。
 *
 * 网页桥是随包 Mod，IPC handler 恒存在；Mod 产物异常也由状态结果表达，不再借插件目录做
 * 第二份可用性判断。
 */
export function useExternalAgentBridgeStatus(
  sessionId: string,
  enabled = true
): Nullable<ExternalAgentBridgeStatus> {
  const [status, setStatus] = useState<Nullable<ExternalAgentBridgeStatus>>(null)
  const active = enabled

  const refresh = useMemoizedFn(async (): Promise<void> => {
    const result = await rendererIpc.chat.externalAgent.getExternalAgentBridgeStatus({ sessionId })
    if (result.ok) setStatus(result.data)
  })

  useEffect(() => {
    if (!active) {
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
  }, [active, refresh, sessionId])

  return status
}
