import { useCallback, useEffect, useRef, useState } from 'react'

import { Result } from '@velaros/core/result'
import type { DesktopUpdateState } from '@velaros/ipc'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

const InitialUpdateState: DesktopUpdateState = {
  revision: 0,
  phase: 'idle',
  currentVersion: '',
}

export function useDesktopUpdate(): {
  readonly state: DesktopUpdateState
  readonly download: () => void
} {
  const [state, setState] = useState<DesktopUpdateState>(InitialUpdateState)
  const notifiedVersion = useRef<Nullable<string>>(null)
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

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
      onAction: () => {
        void rendererIpc.app
          .restartToUpdate()
          .then(Result.unwrap)
          .catch(() => {
            messageLatest.current.error({
              title: tLatest.current('sidebar.updateRestartFailedTitle'),
              description: tLatest.current('sidebar.updateRestartFailedDescription'),
            })
          })
      },
    })
  }, [messageLatest, state.phase, state.targetVersion, tLatest])

  const download = useCallback(() => {
    void rendererIpc.app
      .downloadUpdate()
      .then(Result.unwrap)
      .then((nextState) =>
        setState((currentState) =>
          nextState.revision >= currentState.revision ? nextState : currentState
        )
      )
      .catch(() => {
        messageLatest.current.error({
          title: tLatest.current('sidebar.updateDownloadFailedTitle'),
          description: tLatest.current('sidebar.updateDownloadFailedDescription'),
        })
      })
  }, [messageLatest, tLatest])

  return { state, download }
}
