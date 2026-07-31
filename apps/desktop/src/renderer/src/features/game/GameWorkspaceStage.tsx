import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { AppError } from '@velaros-ai/core/error'

import type { GameRuntimeState } from '@velaros/ipc'

import type { BrowserWebviewElement } from '@hooks/chat/browser/browserPageStage.shared'
import { SharedBrowserWebviewPartition } from '@utils/browser/browserSessionPartition.utils'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/game/GameWorkspaceStage.module.css'

interface GameWorkspaceStageProps {
  sessionId: string
}

/**
 * 可搬移的游戏舞台薄壳。它不持有 dev server 或页面会话；webview 只附着到
 * game_run 创建的同一 BrowserRuntime 会话。
 */
export function GameWorkspaceStage({ sessionId }: GameWorkspaceStageProps): ReactElement {
  const webviewRef = useRef<Nullable<BrowserWebviewElement>>(null)
  const [state, setState] = useState<GameRuntimeState>({
    sessionId,
    running: false,
    url: null,
  })
  const [attachError, setAttachError] = useState<Nullable<string>>(null)

  useEffect(() => {
    let alive = true
    void rendererIpc.workspace.game.getGameRuntimeState({ sessionId }).then((result) => {
      if (alive && result.ok) setState(result.data)
    })
    const unsubscribe = rendererIpc.workspace.game.onGameRuntimeStateChanged((event) => {
      if (event.state.sessionId === sessionId) setState(event.state)
    })
    return () => {
      alive = false
      unsubscribe()
      void rendererIpc.workspace.game.detachGameRuntimePage({ sessionId })
    }
  }, [sessionId])

  const attach = useCallback((): void => {
    const webview = webviewRef.current
    if (!webview || !state.running) return
    try {
      const webContentsId = webview.getWebContentsId()
      if (!Number.isInteger(webContentsId) || webContentsId <= 0) return
      void rendererIpc.workspace.game
        .attachGameRuntimePage({ sessionId, webContentsId })
        .then((result) => {
          if (result.ok) {
            setState(result.data)
            setAttachError(null)
          } else {
            setAttachError(result.error.message)
          }
        })
    } catch (error) {
      setAttachError(AppError.getMessage(error))
    }
  }, [sessionId, state.running])

  useEffect(() => {
    const webview = webviewRef.current
    if (!webview || !state.running) return
    webview.addEventListener('did-attach', attach)
    webview.addEventListener('dom-ready', attach)
    attach()
    return () => {
      webview.removeEventListener('did-attach', attach)
      webview.removeEventListener('dom-ready', attach)
    }
  }, [attach, state.running])

  return (
    <section className={styles.root} data-game-running={state.running}>
      <header className={styles.header}>
        <div>
          <div className={styles.title}>游戏舞台</div>
          <div className={styles.subtitle}>
            {state.running ? state.url : '调用 game_run 启动共享预览'}
          </div>
        </div>
        <span className={styles.status}>{state.running ? '运行中' : '已停止'}</span>
      </header>
      <div className={styles.viewport}>
        {state.running ? (
          <webview
            ref={(element) => {
              webviewRef.current = element as Nullable<BrowserWebviewElement>
            }}
            src="about:blank"
            partition={SharedBrowserWebviewPartition}
            className={styles.webview}
          />
        ) : (
          <div className={styles.empty}>游戏舞台会复用 game_run 启动的页面与进程。</div>
        )}
        {!!attachError && <div className={styles.error}>{attachError}</div>}
      </div>
    </section>
  )
}
