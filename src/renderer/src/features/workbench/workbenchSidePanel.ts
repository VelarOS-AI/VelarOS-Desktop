/** 工作台右侧文件栏的开合状态由当前会话持有。 */
import { useCallback, useState } from 'react'

export interface WorkbenchSidePanelControl {
  onChatRailChange?: (element: Nullable<HTMLDivElement>) => void
  open: boolean
  onChange(open: boolean): void
}

export function useWorkbenchSidePanel(sessionId: string): WorkbenchSidePanelControl {
  const [openSessions, setOpenSessions] = useState(() => new Set<string>())
  const onChange = useCallback(
    (open: boolean): void => {
      setOpenSessions((current) => {
        if (current.has(sessionId) === open) return current
        const next = new Set(current)
        if (open) next.add(sessionId)
        else next.delete(sessionId)
        return next
      })
    },
    [sessionId]
  )
  return { open: openSessions.has(sessionId), onChange }
}
