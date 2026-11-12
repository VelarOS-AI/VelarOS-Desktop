import { type ReactElement, useEffect, useRef } from 'react'
import type { DesktopBrowserPageCaptureFreezeEvent } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

/** 截图改变页面之前，确认原画面已绘制；日常浏览仍由原生页面承载。 */
export function BrowserCaptureFreeze({
  freeze,
}: {
  freeze: DesktopBrowserPageCaptureFreezeEvent
}): ReactElement {
  const imageRef = useRef<HTMLImageElement>(null)
  const timers = useTimerScope('BrowserCaptureFreeze')
  useEffect(() => {
    let active = true
    void imageRef
      .current!.decode()
      .catch((error: unknown) => {
        Log.tag('BrowserCaptureFreeze').caught('Failed to decode browser capture cover', error)
      })
      .then(() => {
        if (!active) return
        timers.nextFrame(() =>
          timers.nextFrame(() => {
            if (active)
              void rendererIpc.browser
                .confirmBrowserPageCaptureFrozen(freeze.freezeId)
                .catch((error: unknown) => {
                  Log.tag('BrowserCaptureFreeze').caught(
                    'Failed to confirm browser capture cover',
                    error
                  )
                })
          })
        )
      })
    return () => {
      active = false
    }
  }, [freeze.freezeId, timers])
  return (
    <img
      ref={imageRef}
      className={styles.captureFreeze}
      src={freeze.frame!.dataUrl}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}
