import { useEffect, useState } from 'react'

import type { ExternalAgentBridgeStatus } from '@velaros/ipc'

import { useAvailableAppResourcePluginIds } from '@hooks/app/useAppResourcePluginAvailability'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

/**
 * 事件驱动读取网页桥权威状态，不根据模型流空闲时间猜测连接或排队状态。
 *
 * 插件不可用时**一次 IPC 都不发**：桥缺席（未安装 / 将来被停用）时主进程那侧没有 handler，
 * `invoke` 会在 Electron 层直接 reject——那不是 `result.ok === false`，是每次挂载都抛一条
 * 未处理 rejection，而这个 hook 挂在侧栏和聊天页上。可用性信号来自 AppResourcePlugin，
 * 与桥本身死活无关，所以「桥不在」这件事不需要问桥。
 */
export function useExternalAgentBridgeStatus(
  sessionId: string,
  enabled = true
): Nullable<ExternalAgentBridgeStatus> {
  const [status, setStatus] = useState<Nullable<ExternalAgentBridgeStatus>>(null)
  const availablePlugins = useAvailableAppResourcePluginIds()
  const active = enabled && availablePlugins.has('web-agent-bridge')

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
