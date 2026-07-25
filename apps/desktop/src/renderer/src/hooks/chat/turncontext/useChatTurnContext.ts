import { useEffect, useState } from 'react'
import { toNullable } from '@velaros-ai/core'
import type { WorkspaceSpaceKind } from '@velaros-ai/core/constants/workspaceSpaces'
import type { TurnContextPeekSnapshot } from '@velaros-ai/core/types'

import { rendererIpc } from '@/ipc'

/**
 * 会话最新环境回合上下文快照（事件驱动缓存）。
 *
 * - 刷新时机：composer 挂载 / 会话切换 / 收到 Chat_TurnContextChanged 推送（main 侧已防抖）。
 * - 发送冻结路径用 {@link readTurnContextSnapshot} 同步读内存，护栏：发送路径零 IO。
 */
const snapshotsBySession = new Map<string, TurnContextPeekSnapshot>()

export function readTurnContextSnapshot(sessionId: string): Nullable<TurnContextPeekSnapshot> {
  return snapshotsBySession.get(sessionId) ?? null
}

export function useChatTurnContext(
  sessionId: string,
  space: LooseOptional<WorkspaceSpaceKind>,
): Nullable<TurnContextPeekSnapshot> {
  const [snapshot, setSnapshot] = useState<Nullable<TurnContextPeekSnapshot>>(() =>
    readTurnContextSnapshot(sessionId)
  )

  useEffect(() => {
    if (!sessionId || !space) {
      setSnapshot(null)
      return
    }

    let disposed = false
    const refresh = async (): Promise<void> => {
      try {
        const next = await rendererIpc.chat.turnContextPeek({ sessionId, space })
        if (disposed) return
        if (next) snapshotsBySession.set(sessionId, next)
        else snapshotsBySession.delete(sessionId)
        setSnapshot(toNullable(next))
      } catch {
        // arch-guard:silent-catch-ok peek 失败不阻塞 composer；下次推送会重试。
      }
    }

    setSnapshot(readTurnContextSnapshot(sessionId))
    void refresh()
    const unsubscribe = rendererIpc.chat.onTurnContextChanged((event) => {
      if (event.sessionId === sessionId) void refresh()
    })

    return () => {
      disposed = true
      unsubscribe()
    }
  }, [sessionId, space])

  return snapshot
}
