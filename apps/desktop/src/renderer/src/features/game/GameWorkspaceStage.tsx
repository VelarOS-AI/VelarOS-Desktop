import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { isNull } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Text } from '@velaros-ai/ui/primitives/display/Text'

import type { GameRuntimeState, GameRuntimeStatus } from '@velaros/ipc'

import type { BrowserWebviewElement } from '@hooks/chat/browser/browserPageStage.shared'
import { SharedBrowserWebviewPartition } from '@utils/browser/browserSessionPartition.utils'
import { type MessageKey, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/game/GameWorkspaceStage.module.css'

interface GameWorkspaceStageProps {
  sessionId: string
}

const StatusLabelKeys: Record<GameRuntimeStatus, MessageKey> = {
  idle: 'workspace.gameStageIdle',
  running: 'workspace.gameStageRunning',
  stopped: 'workspace.gameStageStopped',
}

/**
 * 可搬移的游戏舞台薄壳。它不持有 dev server 或页面会话；webview 只附着到
 * game_run 创建的同一 BrowserRuntime 会话。
 *
 * ## 文案纪律（真机审出来的两个错，别再犯）
 *  1. **同一句话只说一遍**：副标题此前写「调用 game_run 启动共享预览」，黑屏占位又写
 *     「游戏舞台会复用 game_run 启动的页面与进程」——同一件事两处重复。现在未运行时副标题
 *     只显示状态，怎么启动只在占位里说一次。
 *  2. **状态是三态不是两态**：从未启动过的会话显示「已停止」会被读成「跑挂了」。徽标按
 *     `status` 分档（未启动 / 运行中 / 已停止），三档文案全部走 i18n。
 */
export function GameWorkspaceStage({ sessionId }: GameWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const webviewRef = useRef<Nullable<BrowserWebviewElement>>(null)
  const [state, setState] = useState<GameRuntimeState>({
    sessionId,
    status: 'idle',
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
    <section className={styles.root} data-game-status={state.status}>
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <Text className={styles.title}>{t('workspace.gameStageTitle')}</Text>
          {/* 未运行时副标题只留状态，不重复讲怎么启动（那句话在占位里说一次）。 */}
          {!isNull(state.url) && <Text className={styles.subtitle}>{state.url}</Text>}
        </div>
        <Text className={styles.status}>{t(StatusLabelKeys[state.status])}</Text>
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
          <Text className={styles.empty}>
            {t(
              state.status === 'stopped'
                ? 'workspace.gameStageEmptyStopped'
                : 'workspace.gameStageEmptyIdle'
            )}
          </Text>
        )}
        {!!attachError && <Text className={styles.error}>{attachError}</Text>}
      </div>
    </section>
  )
}
