import { type ReactElement, useEffect, useRef } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { useTimerScope } from '@/hooks/ui/useTimerScope'

import type { BrowserPageCaptureFreeze } from '../hooks/browserPageStage.shared'

import styles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

const log = Log.tag('BrowserCaptureFreeze')

interface BrowserCaptureFreezeViewProps {
  freeze: BrowserPageCaptureFreeze
  onShown: (freezeId: string) => void
}

/**
 * 截图期间盖在页面上的定格图：截整页、截区域、画元素编号时页面会一块块重画、闪编号，用截之前那一屏盖住。
 * 图解码好、画出来之后（等两帧）才回执，主进程这才开始截；解不出来也回执，截图不等它。
 * 一次定格一个实例（按 freezeId 换 key）。
 */
export function BrowserCaptureFreezeView({
  freeze,
  onShown,
}: BrowserCaptureFreezeViewProps): ReactElement {
  const timers = useTimerScope('BrowserCaptureFreeze')
  const imageRef = useRef<HTMLImageElement>(null)

  useEffect(() => {
    const image = imageRef.current
    if (!image) return

    let unmounted = false
    const confirm = (): void => {
      if (!unmounted) onShown(freeze.freezeId)
    }
    void image
      .decode()
      .catch((error: unknown) => {
        log.warn('定格图没解码出来，照常回执', {
          freezeId: freeze.freezeId,
          error: AppError.getMessage(error),
        })
      })
      .then(() => {
        if (unmounted) return
        timers.nextFrame(
          () => timers.nextFrame(confirm, { label: 'browser.captureFreeze.shown' }),
          {
            label: 'browser.captureFreeze.paint',
          }
        )
      })
    return () => {
      unmounted = true
    }
  }, [freeze.freezeId, onShown, timers])

  return (
    <img
      ref={imageRef}
      className={styles.captureFreeze}
      src={freeze.dataUrl}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}
