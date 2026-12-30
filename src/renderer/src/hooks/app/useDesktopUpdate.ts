import { useCallback, useEffect, useState } from 'react'
import type { DesktopUpdateChannel, DesktopUpdateState } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

const InitialUpdateState: DesktopUpdateState = {
  revision: 0,
  phase: 'idle',
  channel: 'stable',
  currentVersion: '',
}

export function useDesktopUpdateState(): DesktopUpdateState {
  const [state, setState] = useState<DesktopUpdateState>(InitialUpdateState)

  useEffect(() => {
    let active = true
    const applyState = (nextState: DesktopUpdateState): void => {
      if (active) {
        setState((currentState) =>
          nextState.revision >= currentState.revision ? nextState : currentState
        )
      }
    }
    const unsubscribe = rendererIpc.app.onUpdateStateChanged(applyState)
    void rendererIpc.app
      .getUpdateState()
      .then(Result.unwrap)
      .then(applyState)
      .catch((error) => Log.tag('DesktopUpdate').caught('read update state failed', error))
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  return state
}

export async function setDesktopUpdateChannel(
  channel: DesktopUpdateChannel
): Promise<DesktopUpdateState> {
  return Result.unwrap(await rendererIpc.app.setUpdateChannel(channel))
}

export async function checkDesktopUpdates(): Promise<DesktopUpdateState> {
  return Result.unwrap(await rendererIpc.app.checkForUpdates())
}

export async function downloadDesktopUpdate(): Promise<DesktopUpdateState> {
  return Result.unwrap(await rendererIpc.app.downloadUpdate())
}

export function useDesktopUpdate(): {
  readonly state: DesktopUpdateState
  readonly download: () => void
  readonly pause: () => void
  readonly restart: () => void
} {
  const state = useDesktopUpdateState()
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  const [requestedRevision, setRequestedRevision] = useState<number>()
  const restart = useCallback(() => {
    if (state.phase !== 'downloaded' || requestedRevision === state.revision) return
    setRequestedRevision(state.revision)
    void rendererIpc.app
      .restartToUpdate()
      .then(Result.unwrap)
      .catch((error) => {
        setRequestedRevision(undefined)
        Log.tag('DesktopUpdate').caught('restart update failed', error)
        messageLatest.current.error({
          title: tLatest.current('sidebar.updateRestartFailedTitle'),
          description: tLatest.current('sidebar.updateRestartFailedDescription'),
        })
      })
  }, [messageLatest, requestedRevision, state.phase, state.revision, tLatest])

  const download = useCallback(() => {
    void downloadDesktopUpdate().catch(() => {
      messageLatest.current.error({
        title: tLatest.current('sidebar.updateDownloadFailedTitle'),
        description: tLatest.current('sidebar.updateDownloadFailedDescription'),
      })
    })
  }, [messageLatest, tLatest])

  const pause = useCallback(() => {
    void rendererIpc.app
      .pauseUpdate()
      .then(Result.unwrap)
      .catch((error) => {
        Log.tag('DesktopUpdate').caught('pause update failed', error)
        messageLatest.current.error({ title: tLatest.current('sidebar.updateDownloadFailedTitle') })
      })
  }, [messageLatest, tLatest])

  // 交接 IPC 前立即显示等待，主进程广播接管其后的状态（包括异步安装错误）。
  const pending = state.phase === 'downloaded' && state.revision === requestedRevision
  return { state: pending ? { ...state, phase: 'restarting' } : state, download, pause, restart }
}
