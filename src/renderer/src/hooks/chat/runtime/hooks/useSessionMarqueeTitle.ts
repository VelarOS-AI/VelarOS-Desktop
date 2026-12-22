import { useEffect, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { restoreDesktopConversationMessageGroups } from '@shared/conversation/DesktopChatPersistenceAdapter'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { rendererIpc } from '@/ipc'

import { expandSessionTitle } from '../../state/session/chatSessionMessageState'
import { getChatState } from '../models/chatStore'

const MarqueeDelayMs = 500
const log = Log.tag('session-marquee')

async function resolveMarqueeTitle(sessionId: string, title: string): Promise<string> {
  if (!title.endsWith('…')) return title
  const session = getChatState().sessions.find((item) => item.id === sessionId)
  if (!session || session.titleManuallyEdited || session.title !== title) return title
  if (!session.messagePaging?.loadedFromIndex) return expandSessionTitle(title, session.messages)

  // 长会话只读取首条消息，既不翻动聊天记录，也不把整段输入写进会话索引。
  try {
    const page = Result.unwrap(
      await rendererIpc.chat.loadOlderMessages({
        sessionId,
        branchId: session.activeBranchId,
        beforeIndex: 1,
        count: 1,
      })
    )
    const [first] = restoreDesktopConversationMessageGroups([page.messages], page.payloads)
    return expandSessionTitle(title, first)
  } catch (error) {
    log.caught('Failed to read session title source', error, { sessionId })
    return title
  }
}

export function useSessionMarqueeTitle(
  sessionId: string,
  title: string,
  active: boolean
): Nullable<string> {
  const timers = useTimerScope('session-marquee')
  const [expanded, setExpanded] = useState<Nullable<string>>(null)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    const timer = timers.after(MarqueeDelayMs, () => {
      void resolveMarqueeTitle(sessionId, title).then((text) => {
        if (!cancelled) setExpanded(text)
      })
    })
    return () => {
      cancelled = true
      timer.cancel()
      setExpanded(null)
    }
  }, [active, sessionId, title, timers])

  return active ? expanded : null
}
