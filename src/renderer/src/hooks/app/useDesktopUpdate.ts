import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopUpdateState } from '@velaros/ipc'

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
  const notifiedVersion = useRef<Nullable<string>>(null)
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  const restart = useCallback(() => {
    void rendererIpc.app
      .restartToUpdate()
      .then(Result.unwrap)
      .catch((error) => {
        Log.tag('DesktopUpdate').caught('restart update failed', error)
        messageLatest.current.error({
          title: tLatest.current('sidebar.updateRestartFailedTitle'),
          description: tLatest.current('sidebar.updateRestartFailedDescription'),
        })
      })
  }, [messageLatest, tLatest])

  useEffect(() => {
    if (
      state.phase !== 'downloaded' ||
      !state.targetVersion ||
      notifiedVersion.current === state.targetVersion
    )
      return
    notifiedVersion.current = state.targetVersion
    messageLatest.current.success({
      title: tLatest.current('sidebar.updateDownloadedTitle'),
      description: tLatest.current('sidebar.updateDownloadedDescription', {
        version: state.targetVersion,
      }),
      actionLabel: tLatest.current('sidebar.updateRestartNow'),
      duration: 15_000,
      onAction: restart,
    })
  }, [messageLatest, restart, state.phase, state.targetVersion, tLatest])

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

  return { state, download, pause, restart }
}
