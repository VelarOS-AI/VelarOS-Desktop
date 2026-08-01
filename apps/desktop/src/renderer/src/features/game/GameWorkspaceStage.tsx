/**
 * 可搬移的游戏舞台薄壳：**工具条 + 按比例居中的画面区 + 调试抽屉**。
 * 它不持有开发服务器或页面会话——嵌入页只是那条运行态的呈现目标。
 *
 * ## 这一版推翻了什么（真机截图逐条落实）
 * 1. **顶部不再是说明栏**。「游戏舞台」四个字在告诉用户他已经知道的事；换成工程身份 +
 *    一整排真能按的控件（起停 / 重启 / 重载 / 换幕 / 缩放 / 截图 / 开发者工具 / 调试）。
 * 2. **画面区不再是占满的纯黑矩形**。按工程声明的画布比例居中留边，
 *    于是不管跑没跑，人都看得出这个游戏是什么形状。
 * 3. **占位文案不再是写给模型的**。原来那句「调用 game_run 启动预览」人根本执行不了，
 *    只能去求 AI；现在这一格是工程摘要 + 逐条体检 + 一个真能按的启动键
 *    （跑不起来时如实说缺什么，而不是摆一个按下去必然失败的按钮）。
 * 4. **运行中与未运行不再长得一样**：运行时画框换底、下方给出真实地址，接管中还有进度条。
 *
 * ## 本轮判决：`<webview>` 是常驻容器，不是运行态的产物
 * 上一版只在 `running` 为真时才挂 `<webview>`，而 `running` 要等页面开出来、页面又只能开在
 * 一块已经登记给主进程的 webview 上——互为前提，「启动」永远打不开画面。现在容器先在场，
 * 空态改成盖在它上面的一层；这也让「正在接管游戏页面…」第一次成为真正可达的状态
 * （会话切走再切回来时页面还在跑，而新的 webview 尚未被投进去）。
 *
 * ## 布局复用而非另造
 * 画面区沿用浏览器空间那套表达（外框量尺寸 → 内框按 CSS 变量布局并缩放），
 * 但缩放语义不同——网页永不放大，游戏画布要放大，判据写在 {@link resolveGameStageViewport}。
 */
import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from 'react'
import { isNotNull } from '@velaros-ai/core'
import { Text } from '@velaros-ai/ui/primitives/display/Text'

import { SharedBrowserWebviewPartition } from '@utils/browser/browserSessionPartition.utils'
import { GameStageDebugDrawer } from '@/features/game/GameStageDebugDrawer'
import { GameStageEmptyState } from '@/features/game/GameStageEmptyState'
import { canStartGameStage, resolveGameStageChecks } from '@/features/game/gameStageReadiness'
import { GameStageToolbar } from '@/features/game/GameStageToolbar'
import { resolveGameStageViewport } from '@/features/game/gameStageViewport'
import { useGameStageModel } from '@/features/game/useGameStageModel'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/game/GameWorkspaceStage.module.css'

interface GameWorkspaceStageProps {
  sessionId: string
  /**
   * 会话**声明**的游戏工程根（`ChatSession.rootPath`）。
   *
   * 与 `sendChat.workspaceRoot` 同一个产地：舞台不去查主进程工作区服务的运行态 active root，
   * 那只是这份声明的异步镜像，查它会与首帧读取竞态（判决见 `useGameStageModel` 文件头第 5 条）。
   */
  projectRoot: Nullable<string>
}

/** 工程摘要缺席时的画布回落。它只影响画框比例，不参与任何运行判定。 */
const FallbackCanvas = { width: 960, height: 540 } as const

export function GameWorkspaceStage({
  sessionId,
  projectRoot,
}: GameWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const model = useGameStageModel(sessionId, projectRoot)
  const viewportRef = useRef<Nullable<HTMLDivElement>>(null)
  const [available, setAvailable] = useState({ width: 0, height: 0 })
  const { overview, runtime } = model.snapshot
  const checks = resolveGameStageChecks(model.snapshot.readiness, model.activeSceneId)
  const canStart = canStartGameStage(checks)
  const canvas = overview
    ? { width: overview.canvasWidth, height: overview.canvasHeight }
    : FallbackCanvas
  const presentation = resolveGameStageViewport(available, canvas, model.zoom)
  const zoomPercent = Math.round(presentation.displayScale * 100)
  // 页面在跑、但还没投进当前这块 webview——真实可达的一小段，见文件头判决。
  const attaching = runtime.running && !runtime.presented && !isNotNull(model.attachError)
  const frameStyle = {
    '--game-stage-layout-width': `${presentation.layoutWidth}px`,
    '--game-stage-layout-height': `${presentation.layoutHeight}px`,
    '--game-stage-display-scale': String(presentation.displayScale),
    '--game-stage-display-width': `${presentation.layoutWidth * presentation.displayScale}px`,
    '--game-stage-display-height': `${presentation.layoutHeight * presentation.displayScale}px`,
  } as CSSProperties

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const measure = (): void => {
      const rect = element.getBoundingClientRect()
      setAvailable({
        width: Math.max(0, Math.round(rect.width)),
        height: Math.max(0, Math.round(rect.height)),
      })
    }
    measure()
    if (!window.ResizeObserver) {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <section className={styles.root} aria-label={t('workspace.gameStageTitle')}>
      <GameStageToolbar
        snapshot={model.snapshot}
        activeSceneId={model.activeSceneId}
        canStart={canStart}
        pendingAction={model.pendingAction}
        debugOpen={model.debugOpen}
        zoomPercent={zoomPercent}
        onStart={model.run}
        onStop={model.stop}
        onRestart={model.restart}
        onSelectScene={model.selectScene}
        onReload={model.reloadPage}
        onOpenDevTools={model.openDevTools}
        onScreenshot={model.captureScreenshot}
        onZoomIn={() => model.stepZoom('in', presentation.displayScale)}
        onZoomOut={() => model.stepZoom('out', presentation.displayScale)}
        onZoomFit={() => model.setZoom('fit')}
        onToggleDebug={() => model.setDebugOpen(!model.debugOpen)}
      />

      <div className={styles.viewportShell} ref={viewportRef} data-game-status={runtime.status}>
        <div className={styles.stageFrame} style={frameStyle} data-running={runtime.running}>
          {/* 缩放用 transform，而 transform 不占位——外面这层撑到缩放后的尺寸，
              放大超过画框时才有得可滚（否则只能看见左上角那一块，且没法平移）。 */}
          <div className={styles.webviewSizer}>
            <webview
              ref={model.attachWebview}
              src="about:blank"
              partition={SharedBrowserWebviewPartition}
              className={styles.webview}
            />
          </div>
          {attaching && (
            <div className={styles.attachingOverlay} role="status" aria-live="polite">
              <span className={styles.attachingBar} aria-hidden="true" />
              <Text>{t('workspace.gameStageAttaching')}</Text>
            </div>
          )}
        </div>

        {/*
          空态盖在**整块视口**上，而不是塞进 letterbox 画框里。
          画布比例只在真有画面时才有意义；未运行时按 960×540 把内容框死，工程摘要加六行体检
          会被压进一块 509×286 的小卡里——真机第一屏实测正好把「哪一行红了、为什么跑不起来」
          截在滚动条以下，人看不见启动键不出现的原因。webview 与画框仍然常驻挂载
          （那是投递目标必须先在场的前提），只是这一层盖在它上面。
        */}
        {!runtime.running && (
          <div className={styles.emptyOverlay}>
            <GameStageEmptyState
              snapshot={model.snapshot}
              snapshotLoaded={model.snapshotLoaded}
              checks={checks}
              canStart={canStart}
              busy={isNotNull(model.pendingAction)}
              onStart={model.run}
            />
          </div>
        )}

        <div className={styles.frameFooter}>
          <Text className={styles.canvasBadge}>
            {t('workspace.gameStageCanvasBadge', {
              width: String(canvas.width),
              height: String(canvas.height),
              percent: String(zoomPercent),
            })}
          </Text>
          {isNotNull(runtime.url) && (
            <Text className={styles.runningUrl}>
              {t('workspace.gameStageRunningAt', { url: runtime.url })}
            </Text>
          )}
        </div>

        {/* 三条提示各占一行、各自单独关掉。上一版三条同一个绝对定位，同时出现时叠成一团
            不可读，而一次点击又把三条一起清掉——挡住视线的那一条根本没法单独关。 */}
        <div className={styles.noticeStack}>
          {isNotNull(model.screenshotPath) && (
            <NoticeBanner
              tone="info"
              text={t('workspace.gameStageScreenshotSaved', { path: model.screenshotPath })}
              dismissLabel={t('workspace.gameStageDismissNotice')}
              onDismiss={() => model.dismissNotice('screenshot')}
            />
          )}
          {isNotNull(model.actionError) && (
            <NoticeBanner
              tone="error"
              text={`${t('workspace.gameStageActionFailed')} · ${model.actionError}`}
              dismissLabel={t('workspace.gameStageDismissNotice')}
              onDismiss={() => model.dismissNotice('action')}
            />
          )}
          {isNotNull(model.attachError) && (
            <NoticeBanner
              tone="error"
              text={`${t('workspace.gameStageAttachFailed')} · ${model.attachError}`}
              dismissLabel={t('workspace.gameStageDismissNotice')}
              onDismiss={() => model.dismissNotice('attach')}
            />
          )}
        </div>
      </div>

      {model.debugOpen && runtime.running && (
        <GameStageDebugDrawer
          snapshot={model.debugSnapshot}
          overlayVisible={runtime.overlayVisible}
          onOverlayVisibleChange={model.setOverlayVisible}
        />
      )}
    </section>
  )
}

/** 提示条本身就是关闭按钮——所以它得是 `<button>`，键盘也要关得掉。 */
function NoticeBanner({
  tone,
  text,
  dismissLabel,
  onDismiss,
}: {
  tone: 'info' | 'error'
  text: string
  dismissLabel: string
  onDismiss: () => void
}): ReactElement {
  return (
    <button
      type="button"
      className={styles.noticeBanner}
      data-tone={tone}
      title={dismissLabel}
      aria-label={`${text} · ${dismissLabel}`}
      onClick={onDismiss}
    >
      {text}
    </button>
  )
}
