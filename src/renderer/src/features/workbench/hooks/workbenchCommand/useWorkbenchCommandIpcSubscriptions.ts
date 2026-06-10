import { useEffect } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import {
  createRunOutputLine,
  createTerminalLine,
  type WorkbenchRunOutputLine,
  type WorkbenchTerminalSessionView,
} from '@/features/workbench/hooks/workbenchCommand/workbenchCommandLines'
import { rendererIpc } from '@/ipc'

export function useWorkbenchCommandIpcSubscriptions(
  activeRunIdRef: MutableRefObject<Nullable<string>>,
  setRunOutputLines: Dispatch<SetStateAction<WorkbenchRunOutputLine[]>>,
  setTerminalSessions: Dispatch<SetStateAction<WorkbenchTerminalSessionView[]>>,
  setIsRunningCommand: Dispatch<SetStateAction<boolean>>
): void {
  useEffect(() => {
    const unsubscribeRunOutput = rendererIpc.workbench.onWorkbenchRunCommandOutput((event) => {
      if (event.runId !== activeRunIdRef.current) return

      if (event.closed) {
        setIsRunningCommand(false)
        return
      }

      if (!event.chunk) return

      setIsRunningCommand(false)
      setRunOutputLines((current) =>
        [...current, createRunOutputLine(event.runId, event.stream, event.chunk)].slice(-800)
      )
    })

    const unsubscribe = rendererIpc.workbench.onWorkbenchTerminalOutput((event) => {
      setTerminalSessions((current) =>
        current.map((session) => {
          if (session.id !== event.sessionId) return session

          return {
            ...session,
            isRunning: event.closed ? false : session.isRunning,
            lines: [...session.lines, createTerminalLine(event.stream, event.chunk)].slice(-500),
          }
        })
      )
    })

    return () => {
      unsubscribeRunOutput()
      unsubscribe()
    }
  }, [activeRunIdRef, setIsRunningCommand, setRunOutputLines, setTerminalSessions])
}
