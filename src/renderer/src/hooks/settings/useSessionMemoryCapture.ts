import { useCallback, useEffect, useState } from 'react'

import type { SessionMemoryCaptureState } from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

interface SessionMemoryCaptureControl {
  state: Nullable<SessionMemoryCaptureState>
  pending: boolean
  /**
   * 勾上 = 允许自动记忆，取消 = 本会话不记。
   *
   * 「跟随全局」不是第三个可点的档：用户点的永远是「要 / 不要」，只有当这个选择与全局一致时
   * 才把覆盖撤掉（写 `null`）——这样后来改全局设置，没被单独指定过的会话会跟着走。
   */
  setEnabled: (enabled: boolean) => Promise<void>
}

/** 单条会话的「自动记忆」开关；默认跟随全局采集开关。 */
export function useSessionMemoryCapture(sessionId: string): SessionMemoryCaptureControl {
  const [state, setState] = useState<Nullable<SessionMemoryCaptureState>>(null)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    let active = true
    void rendererIpc.settings.getSessionMemoryCapture(sessionId).then((result) => {
      if (active) setState(result.ok ? result.data : null)
    })
    return () => {
      active = false
    }
  }, [sessionId])

  const setEnabled = useCallback(
    async (enabled: boolean): Promise<void> => {
      setPending(true)
      try {
        const globalEnabled = state?.globalEnabled ?? true
        const override = enabled === globalEnabled ? null : enabled
        const result = await rendererIpc.settings.setSessionMemoryCapture(sessionId, override)
        if (result.ok) setState(result.data)
      } finally {
        setPending(false)
      }
    },
    [sessionId, state?.globalEnabled]
  )

  return { state, pending, setEnabled }
}
