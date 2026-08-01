/**
 * 游戏舞台的运行态模型：一处收口 IPC、webview 接管、缩放与调试轮询。
 *
 * 组件层只拿投影和回调，不认识 `rendererIpc`（渲染层分层：数据+回调走投影，环境走注入端口）。
 *
 * ## 五条不显然的取舍
 * 1. **快照是整份取回的**，不是「运行态一格 + 摘要一格」。换幕/重启会同时改变运行态、工程摘要
 *    与体检结论；分两次取必然出现一帧自相矛盾的中间态（画面在跑、体检说没有工程）。
 * 2. **调试数据只在抽屉打开且游戏在跑时轮询**。它走的是页面 evaluate，白烧在关着的抽屉上没有
 *    任何收益；而且主进程那条只读通道刻意不进 turn-context，UI 轮询不该污染模型的上下文。
 * 3. **`running` 一变就重新取整份快照**。运行态事件由主进程广播（`game_run`、AI 停服、mod 停用
 *    都会发），舞台因此不需要自己轮询状态。
 * 4. **webview 是常驻容器，不是运行态的产物**。它一挂载就把自己登记给主进程当投递目标——
 *    游戏页面正是靠这块 webview 才建得起 BrowserRuntime 会话。上一版等 `running` 才挂它，
 *    而 `running` 又要等页面开出来，互为前提，启动键永远打不开画面。
 * 5. **工程根是会话声明的，随每一次请求带过去**。上一版主进程自己去查工作区服务的运行态活跃根
 *    ——那只是同一份声明的异步镜像，与舞台首帧读取竞态；真机上抓到的就是「右边模型把工程读得
 *    清清楚楚、左边舞台说没绑目录」，且**读错一次就永远错**（舞台只在挂载时读一次）。现在与
 *    发消息那条路同一个产地、同一种投递方式，首帧不靠竞态取胜。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { isNotNull, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { GameStageDebugSnapshot, GameStageSnapshot } from '@velaros/ipc'

import type { BrowserWebviewElement } from '@hooks/chat/browser/browserPageStage.shared'
import { useLatest, useTimerScope } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { type GameStageZoom, stepGameStageZoom } from './gameStageViewport'

/** 抽屉打开时的读数间隔。再快只会让 evaluate 排队，人也看不出差别。 */
const DebugPollIntervalMs = 1000

/** 停服后把容器归位到这里：不然停下的那一局还在 webview 里空转，只是被空态盖住了。 */
const BlankPage = 'about:blank'

/**
 * 读 webContentsId；**读不到不是故障**。
 *
 * 元素还没挂进 DOM 时 Electron 的 `getWebContentsId()` 直接抛。上一版把这一档也落成
 * 「接管游戏页面失败」的红条，于是每次进舞台都先弹一条不存在的错误——而真相只是
 * `did-attach` 还没到，它到了会再叫一次。
 */
function readWebContentsId(webview: Nullable<BrowserWebviewElement>): Nullable<number> {
  if (!webview) return null
  try {
    const webContentsId = webview.getWebContentsId()
    return Number.isInteger(webContentsId) && webContentsId > 0 ? webContentsId : null
  } catch {
    // arch-guard:silent-catch-ok 元素尚未 attach 到 DOM，`did-attach` 会重新触发登记。
    return null
  }
}

/**
 * 首帧占位快照。
 *
 * `projectRoot` 用**会话声明的那一份**填，而不是 null：这一格 renderer 本来就知道，
 * 填 null 等于让首帧说一句「这个会话没绑目录」的假话——恰恰是这一版要修的那句。
 * 摘要与体检还没读回来，由 {@link GameStageModel.snapshotLoaded} 表达，不用占位值冒充。
 */
function emptySnapshot(sessionId: string, projectRoot: Nullable<string>): GameStageSnapshot {
  return {
    runtime: {
      sessionId,
      status: 'idle',
      running: false,
      url: null,
      presented: false,
      overlayVisible: true,
    },
    projectRoot,
    overview: null,
    readiness: {
      projectManifest: 'missing',
      hasEntryScene: false,
      devCommand: null,
      // null = 「这条工程不靠 node_modules 跑，或还没读出来」；首帧不拿 false 冒充「没装依赖」。
      hasNodeModules: null,
      hasRuntimeHost: false,
    },
  }
}

export type GameStageAction = 'run' | 'stop' | 'restart' | 'reload' | 'screenshot'

/** 画面区下方那一摞提示条；三条同时出现时按这个顺序叠，各自单独关掉。 */
type GameStageNoticeId = 'screenshot' | 'action' | 'attach'

interface GameStageModel {
  snapshot: GameStageSnapshot
  /**
   * 主进程的第一份快照到了没有。
   *
   * 在它为假之前，`snapshot` 里除 `projectRoot` 外都还只是占位——界面据此渲染「正在读取」，
   * 而不是把占位值当结论说出来（诚实优先于可点，蓝图 §6.2.1 第 3 条）。
   */
  snapshotLoaded: boolean
  /** 用户选中的场景；null = 跟随工程入口场景。 */
  selectedSceneId: Nullable<string>
  /** 这次启动真正会开的那一幕：用户选的优先，否则工程入口。体检与启动读的是同一格。 */
  activeSceneId: Nullable<string>
  zoom: GameStageZoom
  pendingAction: Nullable<GameStageAction>
  actionError: Nullable<string>
  attachError: Nullable<string>
  /** 最近一次舞台截图的产物相对路径；这是「截图按钮真的做了事」的唯一凭据。 */
  screenshotPath: Nullable<string>
  debugOpen: boolean
  debugSnapshot: Nullable<GameStageDebugSnapshot>
  /** `<webview>` 的 ref 回调。身份稳定（`useCallback`），可以直接挂在元素上。 */
  attachWebview: (element: Nullable<HTMLWebViewElement>) => void
  run: () => void
  stop: () => void
  restart: () => void
  selectScene: (sceneId: string) => void
  reloadPage: () => void
  openDevTools: () => void
  captureScreenshot: () => void
  setZoom: (zoom: GameStageZoom) => void
  stepZoom: (direction: 'in' | 'out', currentScale: number) => void
  setDebugOpen: (open: boolean) => void
  setOverlayVisible: (visible: boolean) => void
  dismissNotice: (notice: GameStageNoticeId) => void
}

export function useGameStageModel(
  sessionId: string,
  projectRoot: Nullable<string>
): GameStageModel {
  const timers = useTimerScope('GameWorkspaceStage')
  const webviewRef = useRef<Nullable<BrowserWebviewElement>>(null)
  const [snapshot, setSnapshot] = useState<GameStageSnapshot>(() =>
    emptySnapshot(sessionId, projectRoot)
  )
  const [snapshotLoaded, setSnapshotLoaded] = useState(false)
  const [selectedSceneId, setSelectedSceneId] = useState<Nullable<string>>(null)
  const [zoom, setZoom] = useState<GameStageZoom>('fit')
  const [pendingAction, setPendingAction] = useState<Nullable<GameStageAction>>(null)
  const [actionError, setActionError] = useState<Nullable<string>>(null)
  const [attachError, setAttachError] = useState<Nullable<string>>(null)
  const [screenshotPath, setScreenshotPath] = useState<Nullable<string>>(null)
  const [debugOpen, setDebugOpen] = useState(false)
  const [debugSnapshot, setDebugSnapshot] = useState<Nullable<GameStageDebugSnapshot>>(null)
  const running = snapshot.runtime.running
  const activeSceneId = selectedSceneId ?? toNullable(snapshot.overview?.entrySceneId)
  // 会话可能在 IPC 在飞的那几毫秒里被切走；回来的结果必须回查身份再写，
  // 否则就是把上一条会话的运行态写进新会话的舞台（浏览器舞台踩过的同一条串台）。
  const sessionIdRef = useLatest(sessionId)

  const refreshSnapshot = useCallback(async (): Promise<void> => {
    const result = await rendererIpc.workspace.game.getGameStageSnapshot({ sessionId, projectRoot })
    if (sessionIdRef.current !== sessionId) return
    if (!result.ok) {
      // 读失败时**不**翻 loaded：占位快照里的体检结论一条都不可信，把它当结论说出去
      // 就是又一次「界面说的与事实不符」。画面区继续说「正在读取」，原因走红条。
      setActionError(result.error.message)
      return
    }
    setSnapshot(result.data)
    setSnapshotLoaded(true)
  }, [projectRoot, sessionId, sessionIdRef])

  useEffect(() => {
    setSnapshot(emptySnapshot(sessionId, projectRoot))
    setSnapshotLoaded(false)
    void refreshSnapshot()
    const unsubscribe = rendererIpc.workspace.game.onGameRuntimeStateChanged((event) => {
      if (event.state.sessionId !== sessionId) return
      // 运行态是主进程权威；先就地写入让徽标立刻跟上，再补一次整份快照拿摘要与体检。
      setSnapshot((current) => ({ ...current, runtime: event.state }))
      void refreshSnapshot()
    })
    return () => {
      unsubscribe()
      void rendererIpc.workspace.game.detachGameRuntimePage({ sessionId })
    }
  }, [projectRoot, refreshSnapshot, sessionId])

  /**
   * 一次舞台动作的公共壳：置忙 → 跑 → 落错 → 解忙。
   *
   * 主进程侧的起停都回**整份快照**，所以成功路径直接换掉本地快照，不再补一次读；
   * 截图那一档没有快照可换，由调用方自己收结果。
   */
  const runAction = useCallback(
    async (action: GameStageAction, perform: () => Promise<void>): Promise<void> => {
      setPendingAction(action)
      setActionError(null)
      try {
        await perform()
      } catch (error) {
        setActionError(AppError.getMessage(error))
      } finally {
        setPendingAction(null)
      }
    },
    []
  )

  const startWith = useCallback(
    (action: GameStageAction, restart: boolean, sceneId: Nullable<string>): void => {
      void runAction(action, async () => {
        const result = await rendererIpc.workspace.game.runGameRuntime({
          sessionId,
          projectRoot,
          ...(isNotNull(sceneId) ? { sceneId } : {}),
          ...(restart ? { restart: true } : {}),
        })
        if (result.ok) {
          setSnapshot(result.data)
          return
        }
        setActionError(result.error.message)
        // 启动失败后体检结论多半已经变了（缺 package.json / 脚本改了名），重读一次才不会
        // 让人对着一份说「都通过」的清单发呆。
        await refreshSnapshot()
      })
    },
    [projectRoot, refreshSnapshot, runAction, sessionId]
  )

  const run = useCallback((): void => {
    startWith('run', false, activeSceneId)
  }, [activeSceneId, startWith])

  const restart = useCallback((): void => {
    startWith('restart', true, activeSceneId)
  }, [activeSceneId, startWith])

  const stop = useCallback((): void => {
    void runAction('stop', async () => {
      const result = await rendererIpc.workspace.game.stopGameRuntime({ sessionId, projectRoot })
      if (result.ok) {
        setSnapshot(result.data)
        // 容器归位。停服只关掉 dev server 与页面会话，webview 里那一局还在跑自己的帧循环——
        // 被空态盖住而已，人看不见但机器在烧。
        void webviewRef.current?.loadURL?.(BlankPage)
        return
      }
      setActionError(result.error.message)
      await refreshSnapshot()
    })
  }, [projectRoot, refreshSnapshot, runAction, sessionId])

  const selectScene = useCallback(
    (sceneId: string): void => {
      setSelectedSceneId(sceneId)
      // 在跑就当场换幕（重启到那一幕）；没在跑就只是记下「下次启动开哪一幕」。
      if (running) startWith('restart', true, sceneId)
    },
    [running, startWith]
  )

  const captureScreenshot = useCallback((): void => {
    void runAction('screenshot', async () => {
      const result = await rendererIpc.workspace.game.captureGameScreenshot({
        sessionId,
        projectRoot,
      })
      if (result.ok) {
        setScreenshotPath(result.data.path)
        return
      }
      setActionError(result.error.message)
    })
  }, [projectRoot, runAction, sessionId])

  /**
   * 「重新加载页面」走主进程，**不打 `webview.reload()`**。
   *
   * 页面每次加载都把 debug 叠加层复位成 true（那是页面侧的字段初值），而主进程持有这份状态
   * 的权威副本。上一版直接 reload 元素，主进程无从知情，于是重载后抽屉里的开关与画面相反，
   * 人要来回拨两次。经主进程重开页面，复位与播报都在同一处发生。
   */
  const reloadPage = useCallback((): void => {
    void runAction('reload', async () => {
      const result = await rendererIpc.workspace.game.reloadGameRuntimePage({
        sessionId,
        projectRoot,
      })
      if (result.ok) {
        setSnapshot(result.data)
        return
      }
      setActionError(result.error.message)
    })
  }, [projectRoot, runAction, sessionId])

  /**
   * 叠加层开关不留本地态：页面每次 `open()` 都把它复位成 true，`game_screenshot overlay:false`
   * 也会改它。本地各存一份的那一版，重启/换幕后开关显示的与页面实际相反，人要来回拨两次。
   * 这里只发意图，真值由主进程广播回来。
   */
  const setOverlayVisible = useCallback(
    (visible: boolean): void => {
      void rendererIpc.workspace.game
        .setGameOverlayVisible({ sessionId, visible })
        .then((result) => {
          if (!result.ok) setActionError(result.error.message)
        })
    },
    [sessionId]
  )

  /**
   * 把当前这块 webview 登记成页面投递目标。
   *
   * 与运行态**无关**：页面没开时主进程只记下目标（`game_run` 要靠它建会话），页面在跑时
   * 立刻把画面投回来（会话切走再切回来会换一块新的 webview，靠的就是这条路径）。
   */
  const registerWebview = useCallback((): void => {
    const webContentsId = readWebContentsId(webviewRef.current)
    if (!isNotNull(webContentsId)) return
    void rendererIpc.workspace.game
      .attachGameRuntimePage({ sessionId, webContentsId })
      .then((result) => {
        if (sessionIdRef.current !== sessionId) return
        if (result.ok) {
          setSnapshot((current) => ({ ...current, runtime: result.data }))
          setAttachError(null)
        } else {
          setAttachError(result.error.message)
        }
      })
  }, [sessionId, sessionIdRef])

  const attachWebview = useCallback(
    (element: Nullable<HTMLWebViewElement>): void => {
      const webview = element as Nullable<BrowserWebviewElement>
      if (webviewRef.current === webview) return
      webviewRef.current?.removeEventListener('did-attach', registerWebview)
      webviewRef.current?.removeEventListener('dom-ready', registerWebview)
      webviewRef.current = webview
      if (!webview) return
      // `did-attach` 才有 webContentsId；`dom-ready` 覆盖「元素还在、内容换了」那一档。
      webview.addEventListener('did-attach', registerWebview)
      webview.addEventListener('dom-ready', registerWebview)
      registerWebview()
    },
    [registerWebview]
  )

  useEffect(() => {
    if (!debugOpen || !running) {
      setDebugSnapshot(null)
      return
    }
    let alive = true
    const read = (): void => {
      void rendererIpc.workspace.game.readGameDebugSnapshot({ sessionId }).then((result) => {
        if (!alive) return
        // 读不到就把上一份清掉：让抽屉整格消失，而不是把陈旧读数当现状继续显示。
        setDebugSnapshot(result.ok ? result.data : null)
      })
    }
    read()
    const lease = timers.every(DebugPollIntervalMs, read, { unref: true })
    return () => {
      alive = false
      lease.cancel()
    }
  }, [debugOpen, running, sessionId, timers])

  return {
    snapshot,
    snapshotLoaded,
    selectedSceneId,
    activeSceneId,
    zoom,
    pendingAction,
    actionError,
    attachError,
    screenshotPath,
    debugOpen,
    debugSnapshot,
    attachWebview,
    run,
    stop,
    restart,
    selectScene,
    reloadPage,
    openDevTools: () => webviewRef.current?.openDevTools?.(),
    captureScreenshot,
    setZoom,
    stepZoom: (direction, currentScale) => setZoom(stepGameStageZoom(currentScale, direction)),
    setDebugOpen,
    setOverlayVisible,
    dismissNotice: (notice) => {
      if (notice === 'screenshot') setScreenshotPath(null)
      if (notice === 'action') setActionError(null)
      if (notice === 'attach') setAttachError(null)
    },
  }
}
