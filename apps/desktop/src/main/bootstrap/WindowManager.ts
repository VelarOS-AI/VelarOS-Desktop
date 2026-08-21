import { join } from 'node:path'

import { is } from '@electron-toolkit/utils'
import { isArray, isBlank, isEmpty,isFiniteNumber, isFunction, isNonBlankString, isNull, isObject, isPresent, isString, Log, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { optionalWhen, optionalWhenLazy } from '@velaros-ai/core/utils/optionalWhen'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { app, BrowserWindow, Menu, nativeImage, screen, shell } from 'electron'

import { isScheduledTaskSessionId, resolveBrowserRuntimeSessionId } from '@velaros/ipc'
import {
  type AppBrowserPreviewWindowIdentity,
  type AppBrowserPreviewWindowRequest,
  type AppOpenPetWindowRequest,
  type AppOpenSettingsWindowRequest,
  buildMainSettingsWindowRoute,
  IpcChannel,
  type PetChatReplyEvent,
  type PetOnboardingTourAction,
  type PetOnboardingTourCommandRequest,
  type PetOnboardingTourContext,
  type PetOpenContextMenuRequest,
  type PetVoiceGuideFeature,
  type PetVoiceGuideFeatureRequest,
  type PetWindowResizeResult,
} from '@velaros/ipc'

import productionAppIconPath from '../../renderer/public/velaros-icon.png?asset'
import developmentAppIconPath from '../../renderer/public/velaros-icon-dev.png?asset'
import { typedIpc } from '../ipc/TypedIpc'
import { storagePathService } from '../storage/core/PathService'
import { PetWindowStateStore } from '../storage/pet/PetWindowStateStore'

import { resolveApplicationIconVariant } from './ApplicationIdentity'
import {
  BrowserPreviewWindowChromeHeight,
  BrowserPreviewWindowMinimumSize,
  computeBrowserPreviewWindowBounds,
  computeBrowserPreviewWindowMinimumSize,
  fitBrowserPreviewWindowToAspectRatio,
  normalizeBrowserPreviewAspectRatio,
} from './BrowserPreviewWindowPlacement'
import { tagVelarWindow } from './WindowIdentity'
import {
  type InternalPopoutWindowKind,
  resolveInternalPopoutWindowKind,
} from './WindowOpenPolicyCore'

type ManagedWindowOptions = Electron.BrowserWindowConstructorOptions & {
  allowEmbeddedWebviews?: boolean
  showWhenReady?: boolean | (() => boolean)
  rendererRoute?: string
  onCreated?: (window: BrowserWindow) => void
  onClosed?: (window: BrowserWindow) => void
}

type WindowDefaultsOptions = {
  includePreload?: boolean
  useSystemSidebarMaterial?: boolean
}

interface MainWindowManagerOptions {
  /** 主窗口关闭后的回调，用于释放浏览器会话等资源。 */
  onMainWindowClosed?: () => void
}

interface BrowserPreviewWindowRecord {
  target: AppBrowserPreviewWindowRequest
  window: BrowserWindow
  aspectRatio: Nullable<number>
}

/**
 * Electron 桌面窗口管理器。
 *
 * 负责 BrowserWindow 的创建、复用、样式、路由导航、快捷键与安全策略；
 * 不承载服务装配、IPC 业务 handler 注册或进程退出逻辑。
 */
/** 无语泡时窗口只保留 96px 雪碧画布；展开时以同一只猫的位置为锚点向上扩展。 */
const PetCompactWindowLayout = {
  width: 96,
  height: 96,
  spriteOffset: { x: 0, y: 0 },
} as const
const PetExpandedWindowLayout = {
  width: 300,
  height: 340,
  spriteOffset: { x: 102, y: 244 },
} as const
const PetWindowLayoutVersion = 2
const PetVoiceGuideFeatures = new Set<PetVoiceGuideFeature>([
  'memory',
  'skills',
  'tasks',
  'plugins',
  'models',
  'office',
  'widget',
  'html-artifact',
  'velaros-control',
])
const PetOnboardingTourActions = new Set<PetOnboardingTourAction>([
  'open',
  'next',
  'previous',
  'skip-step',
  'exit',
  'choose',
  'activate',
])

function isPetOnboardingTourContext(value: unknown): value is PetOnboardingTourContext {
  if (!isObject(value)) return false
  const context = value as Partial<PetOnboardingTourContext>
  return (
    isString(context.stepId) &&
    !isBlank(context.stepId) &&
    context.stepId.length <= 160 &&
    isFiniteNumber(context.stepNumber) &&
    context.stepNumber >= 1 &&
    isFiniteNumber(context.totalSteps) &&
    context.totalSteps >= context.stepNumber &&
    isString(context.title) &&
    context.title.length <= 500 &&
    isString(context.body) &&
    context.body.length <= 2000 &&
    isString(context.visibleText) &&
    context.visibleText.length <= 4000 &&
    isArray(context.visibleOptions) &&
    context.visibleOptions.length <= 24 &&
    context.visibleOptions.every(
      (option) => isString(option) && !isBlank(option) && option.length <= 200
    ) &&
    isArray(context.selectedOptions) &&
    context.selectedOptions.length <= 24 &&
    context.selectedOptions.every(
      (option) =>
        isString(option) &&
        !isBlank(option) &&
        option.length <= 200 &&
        context.visibleOptions?.includes(option)
    ) &&
    isArray(context.availableActions) &&
    context.availableActions.length <= PetOnboardingTourActions.size &&
    context.availableActions.every((action) => PetOnboardingTourActions.has(action)) &&
    (!isPresent(context.anchorLabel) ||
      (isString(context.anchorLabel) && context.anchorLabel.length <= 500))
  )
}
/** Electron 只有 macOS/Windows 能在鼠标穿透时继续把 move 事件转发给 renderer。 */
const SupportsForwardedPetMouseMoves = process.platform === 'darwin' || process.platform === 'win32'
const ApplicationIconPath =
  resolveApplicationIconVariant(app.isPackaged) === 'production'
    ? productionAppIconPath
    : developmentAppIconPath
const DevelopmentViewportRecoveryIntervalMs = 1_500
const DevelopmentViewportSizeTolerance = 2

class MainWindowManager {
  private readonly DEFAULT_VELAROS_WINDOW_SIZE = { width: 1280, height: 820 } as const
  private readonly DEFAULT_MAIN_WINDOW_MIN_SIZE = { minWidth: 288 } as const

  private readonly log = Log.tag('MainWindow')
  /** Desktop 主窗口：聊天、任务、归档与设置。 */
  private mainWindow: Nullable<BrowserWindow> = null
  /** Browser 子 Agent 的只读观察窗；每条 lane 独立存在，允许错位叠放和自由切层。 */
  private browserPreviewWindows = new Map<string, BrowserPreviewWindowRecord>()
  /** `window.open` 创建的命令台子窗，按发起它的 renderer webContents 归属。 */
  private commandConsoleWindows = new Map<number, BrowserWindow>()
  private petWindow: Nullable<BrowserWindow> = null
  private petWindowExpanded = false
  /** 主窗口发布的当前引导文案快照；宠物窗只能读取，不能注入或改写。 */
  private petOnboardingTourContext: Nullable<PetOnboardingTourContext> = null
  /** 登录门禁默认关闭；只有主窗口确认账号就绪后才允许创建独立宠物窗。 */
  private petWindowAuthenticationReady = false
  /** 桌宠是可选 Mod；窗口与所有宠物 IPC 都服从这一处运行时总闸。 */
  private petModActive = false

  private readonly petWindowStateStore = new PetWindowStateStore(
    storagePathService.getPetWindowStatePath(),
    storagePathService.getLegacyPetWindowStatePath()
  )

  /** 应用图标按进程缓存，避免每次创建窗口都重复解码图片。 */
  private applicationIcon: Nullable<Electron.NativeImage> = null

  constructor(private readonly options: MainWindowManagerOptions = {}) {}

  /** 注册窗口相关 IPC handler。 */
  public registerIpcHandlers(): void {
    typedIpc.main.handle(IpcChannel.App_OpenChatWindow, this.handleOpenChatWindow)
    typedIpc.main.handle(
      IpcChannel.App_FocusCommandConsoleWindow,
      this.handleFocusCommandConsoleWindow
    )
    typedIpc.main.handle(IpcChannel.App_OpenSettingsWindow, this.handleOpenSettingsWindow)
    typedIpc.main.handle(IpcChannel.App_OpenPetWindow, this.handleOpenPetWindow)
    typedIpc.main.handle(
      IpcChannel.Pet_SetAuthenticationReady,
      this.handlePetSetAuthenticationReady
    )
    typedIpc.main.handle(IpcChannel.Pet_Dismiss, this.handlePetDismiss)
    typedIpc.main.handle(IpcChannel.Pet_OpenContextMenu, this.handlePetOpenContextMenu)
    typedIpc.main.handle(IpcChannel.Pet_GetState, this.handlePetGetState)
    typedIpc.main.handle(IpcChannel.Pet_SetExpanded, this.handlePetSetExpanded)
    typedIpc.main.handle(IpcChannel.Pet_ShowVoiceGuideFeature, this.handlePetShowVoiceGuideFeature)
    typedIpc.main.handle(IpcChannel.Pet_ControlOnboardingTour, this.handlePetControlOnboardingTour)
    typedIpc.main.handle(
      IpcChannel.Pet_GetOnboardingTourContext,
      this.handlePetGetOnboardingTourContext
    )
    typedIpc.main.handle(
      IpcChannel.Onboarding_SetVoiceTourContext,
      this.handleSetPetOnboardingTourContext
    )
    typedIpc.main.on(IpcChannel.Pet_Move, this.handlePetMove)
    typedIpc.main.on(IpcChannel.Pet_SetMousePassthrough, this.handlePetSetMousePassthrough)
    typedIpc.main.handle(
      IpcChannel.App_ToggleBrowserPreviewWindow,
      this.handleToggleBrowserPreviewWindow
    )
    typedIpc.main.handle(
      IpcChannel.App_GetBrowserPreviewWindows,
      this.handleGetBrowserPreviewWindows
    )
    typedIpc.main.handle(
      IpcChannel.App_CloseBrowserPreviewWindow,
      this.handleCloseBrowserPreviewWindow
    )
    typedIpc.main.handle(
      IpcChannel.App_SetBrowserPreviewAspectRatio,
      this.handleSetBrowserPreviewAspectRatio
    )
    typedIpc.main.on(
      IpcChannel.App_ActivateBrowserPreviewWindow,
      this.handleActivateBrowserPreviewWindow
    )
    typedIpc.main.on(
      IpcChannel.App_MoveBrowserPreviewWindow,
      this.handleMoveBrowserPreviewWindow
    )
  }

  /** 注册 app 级窗口事件：快捷键安装与 macOS Dock 激活补窗。 */
  public registerAppHandlers(): void {
    app.on('browser-window-created', this.handleBrowserWindowCreated)
    app.on('activate', this.handleAppActivate)
  }

  /** macOS Dock 图标与窗口共用同一套应用图标资源。 */
  public applyDockIcon(): void {
    app.dock?.setIcon(this.getApplicationIcon())
  }

  /** 创建主窗口；实际显示等待 renderer ready-to-show，避免用户看到白屏。 */
  public async createMainWindow(): Promise<BrowserWindow> {
    return this.createManagedWindow(
      {
        ...this.DEFAULT_VELAROS_WINDOW_SIZE,
        ...this.DEFAULT_MAIN_WINDOW_MIN_SIZE,
        webPreferences: {
          webviewTag: true,
        },
        allowEmbeddedWebviews: true,
        onCreated: (window) => {
          tagVelarWindow(window, 'main')
          this.mainWindow = window
        },
        onClosed: (window) => {
          if (this.mainWindow === window) {
            this.mainWindow = null
            this.closeAllBrowserPreviewWindows()
            this.options.onMainWindowClosed?.()
          }
        },
      },
      { useSystemSidebarMaterial: true }
    )
  }

  /** 创建带统一 Desktop 默认项的独立业务窗口。 */
  private async createManagedWindow(
    {
      allowEmbeddedWebviews = false,
      showWhenReady = true,
      rendererRoute,
      onCreated,
      onClosed,
      ...windowOptions
    }: ManagedWindowOptions,
    defaults: WindowDefaultsOptions = {}
  ): Promise<BrowserWindow> {
    const window = new BrowserWindow(this.createWindowOptions(windowOptions, defaults))

    if (defaults.useSystemSidebarMaterial) {
      this.applySystemSidebarMaterial(window)
    }
    this.installDevelopmentViewportRecovery(window)

    onCreated?.(window)
    window.on('ready-to-show', () => {
      const shouldShow = isFunction(showWhenReady) ? showWhenReady() : showWhenReady
      if (shouldShow) {
        window.show()
      }
    })
    window.on('closed', () => onClosed?.(window))
    this.configureExternalNavigation(window)
    if (allowEmbeddedWebviews) {
      this.configureEmbeddedWebviews(window)
    }
    await this.loadRendererRoute(window, rendererRoute)

    return window
  }

  /**
   * CDP/Puppeteer 调试客户端断开后可能遗留设备尺寸覆盖。此时 Electron 原生窗口仍是
   * 实际尺寸，而渲染视口被固定在常见的 800x600，导致右侧和底部露出透明背景。
   *
   * 生产环境不开放 DevTools；开发环境保留有意停靠 DevTools 的尺寸变化，但在渲染视口
   * 与原生内容边界持续不一致时修复陈旧覆盖。
   */
  private installDevelopmentViewportRecovery(window: BrowserWindow): void {
    if (!is.dev) return

    const { webContents } = window
    let recovering = false
    let lastRecoveredSignature = ''

    const recover = async (): Promise<void> => {
      if (
        recovering ||
        window.isDestroyed() ||
        webContents.isDestroyed() ||
        webContents.isLoadingMainFrame() ||
        webContents.isDevToolsOpened()
      )
        return

      recovering = true
      try {
        const viewport = (await webContents.executeJavaScript(
          '({ width: window.innerWidth, height: window.innerHeight })',
          true
        )) as { width?: unknown; height?: unknown }
        if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)) return

        const contentBounds = window.getContentBounds()
        const viewportWidth = Number(viewport.width)
        const viewportHeight = Number(viewport.height)
        const stale =
          Math.abs(viewportWidth - contentBounds.width) > DevelopmentViewportSizeTolerance ||
          Math.abs(viewportHeight - contentBounds.height) > DevelopmentViewportSizeTolerance
        if (!stale) return

        webContents.disableDeviceEmulation()
        let attachedForRecovery = false
        try {
          if (!webContents.debugger.isAttached()) {
            webContents.debugger.attach('1.3')
            attachedForRecovery = true
          }
          if (!attachedForRecovery) return
          await webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
            width: contentBounds.width,
            height: contentBounds.height,
            deviceScaleFactor: 0,
            mobile: false,
          })
          await webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride')
        } finally {
          if (attachedForRecovery && webContents.debugger.isAttached()) {
            webContents.debugger.detach()
          }
        }
        webContents.invalidate()
        const signature = `${viewportWidth}x${viewportHeight}->${contentBounds.width}x${contentBounds.height}`
        if (signature !== lastRecoveredSignature) {
          lastRecoveredSignature = signature
          this.log.warn('recovered stale development renderer viewport', { signature })
        }
      } catch (error) {
        if (!window.isDestroyed() && !webContents.isDestroyed()) {
          this.log.debug('development renderer viewport recovery skipped', error)
        }
      } finally {
        recovering = false
      }
    }

    const scheduleRecovery = (): void => {
      void recover()
    }
    const recoveryTimers = new TimerScope({ name: 'WindowManager.developmentViewportRecovery' })
    recoveryTimers.every(DevelopmentViewportRecoveryIntervalMs, scheduleRecovery, {
      label: 'development-viewport-recovery',
      unref: true,
    })
    window.on('resize', scheduleRecovery)
    window.on('maximize', scheduleRecovery)
    window.on('unmaximize', scheduleRecovery)
    window.on('restore', scheduleRecovery)
    window.on('focus', scheduleRecovery)
    webContents.on('did-finish-load', scheduleRecovery)
    webContents.on('devtools-closed', scheduleRecovery)
    window.once('closed', () => recoveryTimers.dispose())
  }

  private createWindowOptions(
    windowOptions: Electron.BrowserWindowConstructorOptions,
    defaults: WindowDefaultsOptions = {}
  ): Electron.BrowserWindowConstructorOptions {
    const includePreload = defaults.includePreload ?? true

    return {
      show: false,
      paintWhenInitiallyHidden: true,
      icon: this.getApplicationIcon(),
      titleBarStyle: 'hiddenInset',
      ...(process.platform === 'darwin' && defaults.useSystemSidebarMaterial
        ? {
            backgroundColor: '#00000000',
            transparent: true,
            vibrancy: 'sidebar' as const,
            visualEffectState: 'active' as const,
          }
        : {}),
      ...windowOptions,
      webPreferences: {
        preload: optionalWhenLazy(includePreload, () => join(__dirname, '../preload/index.js')),
        backgroundThrottling: false,
        transparent: optionalWhen(defaults.useSystemSidebarMaterial, true),
        ...(windowOptions.webPreferences ?? {}),
        // 生产包从 BrowserWindow 能力层关闭 DevTools，而不只是隐藏菜单或快捷键。
        devTools: is.dev,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    }
  }

  /** macOS 系统级侧栏材质需要窗口、webContents 和 renderer 三层同时保留透明通道。 */
  private applySystemSidebarMaterial(window: BrowserWindow): void {
    if (process.platform !== 'darwin') return

    window.setBackgroundColor('#00000000')
    window.setWindowButtonVisibility(true)
    window.setVibrancy('sidebar', { animationDuration: 0 })
    this.log.info('macOS sidebar material enabled', {
      backgroundColor: '#00000000',
      transparent: true,
      vibrancy: 'sidebar',
      visualEffectState: 'active',
      webContentsTransparent: true,
    })
  }

  /**
   * 窗口去重键 = 解析后的**浏览器运行时会话 id**，不是 `sessionId + scope` 的二元组。
   *
   * 一张浏览器页面只该有一个观察窗：`{sessionId}` 与 `{sessionId, browserScopeId: sessionId}`
   * 指向同一张页面，二元组键会给它们各开一个窗、各起一条 CDP screencast，而
   * `BrowserScreenshotEngine.previewStreams` 按运行时 id 单例——第二条会被
   * 「该后台浏览器画中画已经在实时同步」直接拒掉，用户得到一个永远转圈的空窗。
   */
  private getBrowserPreviewWindowKey(target: AppBrowserPreviewWindowIdentity): string {
    return resolveBrowserRuntimeSessionId(target)
  }

  private normalizeBrowserPreviewWindowTarget(
    request: LooseOptional<AppBrowserPreviewWindowRequest>
  ): Nullable<AppBrowserPreviewWindowRequest> {
    const sessionId = request?.sessionId?.trim()
    const browserScopeId = request?.browserScopeId?.trim()
    const title = request?.title?.trim().slice(0, 160)
    if (
      !sessionId ||
      !title ||
      isScheduledTaskSessionId(sessionId) ||
      sessionId.length > 200 ||
      (browserScopeId ?? '').length > 200
    )
      return null

    return {
      sessionId,
      browserScopeId: optionalWhen(isNonBlankString, browserScopeId),
      title,
      locale: request?.locale === 'en-US' ? 'en-US' : 'zh-CN',
    }
  }

  private getBrowserPreviewWindowRoute(target: AppBrowserPreviewWindowRequest): string {
    const searchParams = new URLSearchParams({
      sessionId: target.sessionId,
      title: target.title,
      locale: target.locale,
    })
    if (target.browserScopeId) searchParams.set('browserScopeId', target.browserScopeId)
    return `/browser-preview?${searchParams.toString()}`
  }

  private getBrowserPreviewWindowIdentities(): AppBrowserPreviewWindowIdentity[] {
    return [...this.browserPreviewWindows.values()].flatMap(({ target, window }) =>
      window.isVisible()
        ? [
            {
              sessionId: target.sessionId,
              browserScopeId: optionalWhen(isNonBlankString, target.browserScopeId),
            },
          ]
        : []
    )
  }

  private notifyBrowserPreviewWindowsChanged(): void {
    const identities = this.getBrowserPreviewWindowIdentities()
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      try {
        typedIpc.renderer.send(
          window.webContents,
          IpcChannel.App_BrowserPreviewWindowsChanged,
          identities
        )
      } catch (error) {
        this.log.debug('browser preview window state notification skipped', {
          windowId: window.id,
          error: String(error),
        })
      }
    }
  }

  /**
   * 以系统画中画的方式展示独立观察窗：不设置 parent，避免被主窗口裁剪或跟随最小化；
   * macOS 用 showInactive 保持当前工作焦点，用户仍可直接拖动、缩放和切层。
   */
  private presentBrowserPreviewWindow(record: BrowserPreviewWindowRecord): void {
    if (record.window.isDestroyed()) return
    if (record.window.isMinimized()) record.window.restore()
    if (!record.window.isVisible()) {
      if (process.platform === 'darwin') record.window.showInactive()
      else record.window.show()
    }
    this.promoteBrowserPreviewWindow(record.window)
  }

  /** 同级画中画用相对层级排序，避免 moveTop 在 macOS floating level 内不生效。 */
  private promoteBrowserPreviewWindow(window: BrowserWindow): void {
    if (window.isDestroyed()) return
    const level = process.platform === 'darwin' ? 'floating' : 'normal'
    for (const record of this.browserPreviewWindows.values()) {
      if (record.window.isDestroyed()) continue
      record.window.setAlwaysOnTop(true, level, record.window === window ? 1 : 0)
    }
    window.moveTop()
  }

  private async createBrowserPreviewWindow(
    target: AppBrowserPreviewWindowRequest,
    ownerWindow: Nullable<BrowserWindow>
  ): Promise<BrowserWindow> {
    const key = this.getBrowserPreviewWindowKey(target)
    const display = ownerWindow
      ? screen.getDisplayMatching(ownerWindow.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const bounds = computeBrowserPreviewWindowBounds(
      display.workArea,
      this.browserPreviewWindows.size
    )

    return this.createManagedWindow({
      ...bounds,
      minWidth: BrowserPreviewWindowMinimumSize.width,
      minHeight: BrowserPreviewWindowMinimumSize.height,
      title: target.title,
      frame: false,
      backgroundColor: '#ffffff',
      alwaysOnTop: true,
      hasShadow: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      resizable: true,
      movable: true,
      focusable: true,
      skipTaskbar: true,
      roundedCorners: true,
      rendererRoute: this.getBrowserPreviewWindowRoute(target),
      onCreated: (window) => {
        tagVelarWindow(window, 'browser-preview')
        const record: BrowserPreviewWindowRecord = {
          target,
          window,
          aspectRatio: null,
        }
        this.browserPreviewWindows.set(key, record)
        if (process.platform === 'darwin') {
          window.setWindowButtonVisibility(false)
          window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
        }
        this.promoteBrowserPreviewWindow(window)
        // 同级 always-on-top 窗口按最近点击重新排序，点击哪个就把哪个提到最前。
        window.on('focus', () => {
          if (window.isDestroyed()) return
          this.promoteBrowserPreviewWindow(window)
        })
        this.notifyBrowserPreviewWindowsChanged()
      },
      onClosed: (window) => {
        const current = this.browserPreviewWindows.get(key)
        if (current?.window !== window) return
        this.browserPreviewWindows.delete(key)
        this.notifyBrowserPreviewWindowsChanged()
      },
    })
  }

  /**
   * Hooks/自动化使用的幂等显示入口。它只负责拉起原生独立窗口，不切换 lane 运行态；
   * 同一 parent session + instance 已存在时复用，避免重复创建悬浮窗。
   */
  public readonly showBrowserPreviewWindow = async (input: {
    target: AppBrowserPreviewWindowRequest
    ownerWindow?: LooseOptional<BrowserWindow>
  }): Promise<{
    windowId: number
    visible: boolean
    alwaysOnTop: boolean
    movable: boolean
    resizable: boolean
    bounds: Electron.Rectangle
  }> => {
    const target = this.normalizeBrowserPreviewWindowTarget(input.target)
    if (!target) {
      throw new AppError('VALIDATION', 'Invalid browser picture-in-picture target.')
    }

    const key = this.getBrowserPreviewWindowKey(target)
    let record = this.browserPreviewWindows.get(key)
    if (!record || record.window.isDestroyed()) {
      const window = await this.createBrowserPreviewWindow(
        target,
        this.getAliveWindow(input.ownerWindow) ?? this.getAliveWindow(this.mainWindow)
      )
      record = this.browserPreviewWindows.get(key)
      if (!record || record.window !== window) {
        throw new AppError('INVARIANT', 'Browser picture-in-picture window was not registered.')
      }
    }

    this.presentBrowserPreviewWindow(record)
    this.notifyBrowserPreviewWindowsChanged()
    this.log.info('browser picture-in-picture window shown', {
      sessionId: target.sessionId,
      browserScopeId: target.browserScopeId,
      windowId: record.window.id,
      bounds: record.window.getBounds(),
    })
    return {
      windowId: record.window.id,
      visible: record.window.isVisible(),
      alwaysOnTop: record.window.isAlwaysOnTop(),
      movable: record.window.isMovable(),
      resizable: record.window.isResizable(),
      bounds: record.window.getBounds(),
    }
  }

  private closeAllBrowserPreviewWindows(): void {
    for (const record of [...this.browserPreviewWindows.values()]) {
      if (!record.window.isDestroyed()) record.window.close()
    }
  }

  private findBrowserPreviewWindowByWebContents(
    webContents: Electron.WebContents
  ): Nullable<BrowserPreviewWindowRecord> {
    return toNullable(
      [...this.browserPreviewWindows.values()].find(
        (record) => record.window.webContents === webContents
      )
    )
  }

  private getAliveWindow(window?: LooseOptional<BrowserWindow>): Nullable<BrowserWindow> {
    return window && !window.isDestroyed() ? window : null
  }

  /** 统一单例窗口的存活复用逻辑。 */
  private async getOrCreateWindow(
    window: LooseOptional<BrowserWindow>,
    createWindow: () => Promise<BrowserWindow>
  ): Promise<BrowserWindow> {
    return this.getAliveWindow(window) ?? createWindow()
  }

  /** 主窗口可能被用户关闭；需要跳转时先复用现有窗口，否则重新创建。 */
  private async getOrCreateMainWindow(): Promise<BrowserWindow> {
    return this.getOrCreateWindow(this.mainWindow, () => this.createMainWindow())
  }

  /**
   * 桌面宠物窗口：无边框透明置顶小窗，独立活在桌面上（主窗口最小化也在）。
   * 单实例；重复打开即前置。窗口位置固定，不跟随光标也不自动漫游。
   */
  public readonly openPetWindow = async (request?: AppOpenPetWindowRequest): Promise<void> => {
    if (!this.petModActive) {
      this.log.debug('pet window open ignored while pet mod is inactive')
      return
    }
    if (!this.petWindowAuthenticationReady) {
      this.log.debug('pet window open ignored before authentication is ready')
      return
    }

    const sendGreeting = (window: BrowserWindow): void => {
      const greeting = request?.greeting
      if (!greeting || window.isDestroyed()) return

      const showGreeting = (): void => {
        if (window.isDestroyed()) return
        typedIpc.renderer.send(window.webContents, IpcChannel.Pet_ChatReply, {
          kind: 'reply',
          text: greeting,
          autoDismissMs: request?.greetingAutoDismissMs,
          speak: request?.speakGreeting,
        })
      }

      if (!request?.wakeBeforeGreeting) {
        showGreeting()
        return
      }

      typedIpc.renderer.send(window.webContents, IpcChannel.Pet_ChatReply, { kind: 'wake' })
      void TimerScope.sleep(500, { label: 'pet.wakeBeforeGreeting' }).then(showGreeting)
    }

    const alive = this.getAliveWindow(this.petWindow)
    if (alive) {
      alive.showInactive()
      sendGreeting(alive)
      if (request?.startRealtimeOnboarding) {
        typedIpc.renderer.send(alive.webContents, IpcChannel.Pet_ChatReply, {
          kind: 'start-realtime-onboarding',
        })
      }
      return
    }

    const persisted = this.petWindowStateStore.read()
    const locale = request?.locale ?? persisted.locale
    const petRouteParams = new URLSearchParams()
    if (locale === 'en-US') petRouteParams.set('locale', 'en-US')
    if (request?.greeting) {
      petRouteParams.set('greeting', request.greeting)
      if (request.greetingAutoDismissMs)
        petRouteParams.set('greetingAutoDismissMs', String(request.greetingAutoDismissMs))
      if (request.speakGreeting) petRouteParams.set('speakGreeting', 'true')
    }
    if (request?.startRealtimeOnboarding) petRouteParams.set('startRealtimeOnboarding', 'true')
    if (request?.modIntroduction) petRouteParams.set('modIntroduction', 'true')
    const petRouteQuery = petRouteParams.toString()
    const display = screen.getPrimaryDisplay()
    const fallbackX = display.workArea.x + 48
    const fallbackY =
      display.workArea.y + display.workArea.height - PetCompactWindowLayout.height - 24
    let initialX = persisted.x ?? fallbackX
    let initialY = persisted.y ?? fallbackY
    if (persisted.layoutVersion !== PetWindowLayoutVersion) {
      if (isPresent(persisted.x)) initialX += PetExpandedWindowLayout.spriteOffset.x
      if (isPresent(persisted.y)) initialY += PetExpandedWindowLayout.spriteOffset.y
    }
    initialX = Math.min(
      Math.max(initialX, display.workArea.x),
      display.workArea.x + display.workArea.width - PetCompactWindowLayout.width
    )
    initialY = Math.min(
      Math.max(initialY, display.workArea.y),
      display.workArea.y + display.workArea.height - PetCompactWindowLayout.height
    )
    const window = await this.createManagedWindow(
      {
        width: PetCompactWindowLayout.width,
        height: PetCompactWindowLayout.height,
        x: initialX,
        y: initialY,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        alwaysOnTop: true,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        hasShadow: false,
        titleBarStyle: 'default',
        rendererRoute: `/pet${petRouteQuery ? `?${petRouteQuery}` : ''}`,
        onClosed: () => {
          this.petWindow = null
          this.petWindowExpanded = false
        },
        onCreated: (created) => {
          tagVelarWindow(created, 'pet')
          // renderer 首帧会根据路由中的问候立即请求展开语泡；必须在页面加载前
          // 就登记窗口，否则首次 resize IPC 会因为 this.petWindow 仍为空而被丢弃。
          this.petWindow = created
          this.petWindowExpanded = false
          // 持久化猫本体的规范位置；展开语泡时窗口左上角会临时向左上偏移。
          created.on('close', () => {
            if (created.isDestroyed()) return
            const bounds = created.getBounds()
            const layout = this.petWindowExpanded ? PetExpandedWindowLayout : PetCompactWindowLayout
            this.petWindowStateStore.write({
              x: bounds.x + layout.spriteOffset.x,
              y: bounds.y + layout.spriteOffset.y,
              layoutVersion: PetWindowLayoutVersion,
            })
          })
        },
      },
      { includePreload: true }
    )
    // 创建透明 renderer 期间 Mod 可能被停用或账号可能退出；异步边界后必须复验，
    // 否则停用动作发生在 onCreated 之前时会漏关，并在停用完成后把窗口重新显示出来。
    if (!this.petModActive || !this.petWindowAuthenticationReady) {
      if (!window.isDestroyed()) window.close()
      return
    }
    window.setAlwaysOnTop(true, 'floating')
    this.petWindow = window
    this.petWindowExpanded = false
    if (SupportsForwardedPetMouseMoves) {
      // 默认让整块透明画布穿透；renderer 在猫或可见语泡下方时再临时接管鼠标。
      window.setIgnoreMouseEvents(true, { forward: true })
    }
    this.petWindowStateStore.write({
      enabled: true,
      introduced: persisted.introduced || request?.modIntroduction === true,
      locale,
      x: initialX,
      y: initialY,
      layoutVersion: PetWindowLayoutVersion,
    })
    // 透明无边框窗的 ready-to-show 不可靠：加载完成后兜底强制显示。
    if (!window.isDestroyed() && !window.isVisible()) window.showInactive()
    this.log.info('pet window opened', { bounds: window.getBounds() })
  }

  /** 收回桌面宠物窗（幂等）。 */
  public readonly closePetWindow = (): void => {
    this.getAliveWindow(this.petWindow)?.close()
  }

  /** Mod Loader 的激活态是桌宠唯一总闸；停用只收起运行时，不抹掉用户常驻偏好。 */
  public readonly setPetModActive = async (active: boolean): Promise<void> => {
    if (this.petModActive === active) return
    this.petModActive = active
    if (!active) {
      this.petOnboardingTourContext = null
      this.closePetWindow()
      return
    }
    try {
      await this.restoreOrIntroduceActivePetMod()
    } catch (error) {
      // Mod 已经激活，介绍窗创建失败只降级本次展示；不能让启用请求呈现失败却留下已激活状态。
      this.log.warn('pet mod activated but its window could not be restored', error)
    }
  }

  private readonly handleOpenPetWindow = async (
    _event: unknown,
    request?: AppOpenPetWindowRequest
  ): Promise<void> => this.openPetWindow(request)

  /** 主窗口同步登录门禁：退出登录立即收起，登录成功后才恢复用户原有常驻选择。 */
  private readonly handlePetSetAuthenticationReady = async (
    event: Electron.IpcMainInvokeEvent,
    ready: boolean
  ): Promise<void> => {
    const mainWindow = this.getAliveWindow(this.mainWindow)
    if (!mainWindow || event.sender !== mainWindow.webContents) return

    this.petWindowAuthenticationReady = ready
    if (!ready) {
      this.closePetWindow()
      return
    }
    await this.restoreOrIntroduceActivePetMod()
  }

  /** 收回宠物（用户主动）：关窗并关掉跨启动常驻。 */
  private readonly handlePetDismiss = async (): Promise<void> => {
    if (!this.petModActive) return
    this.petWindowStateStore.write({ enabled: false })
    this.getAliveWindow(this.petWindow)?.close()
  }

  /** 原生右键菜单只接受宠物窗自身请求；退出复用用户主动收回的持久化路径。 */
  private readonly handlePetOpenContextMenu = async (
    event: Electron.IpcMainInvokeEvent,
    request: PetOpenContextMenuRequest
  ): Promise<void> => {
    const window = this.getAliveWindow(this.petWindow)
    const dismissLabel = request.dismissLabel.trim()
    if (
      !this.petModActive ||
      !window ||
      event.sender !== window.webContents ||
      isBlank(dismissLabel)
    )
      return

    Menu.buildFromTemplate([
      {
        label: dismissLabel,
        click: () => void this.handlePetDismiss(),
      },
    ]).popup({ window })
  }

  /** 设置页开关读取当前常驻状态（窗口活着即视为开）。 */
  private readonly handlePetGetState = async (): Promise<{ enabled: boolean }> => {
    if (!this.petModActive) return { enabled: false }
    if (this.getAliveWindow(this.petWindow)) return { enabled: true }
    return { enabled: this.petWindowStateStore.read().enabled }
  }

  /** 语音引导只接受宠物窗的预定义功能 id，再把请求转给主窗口本地引导宿主。 */
  private readonly handlePetShowVoiceGuideFeature = async (
    event: Electron.IpcMainInvokeEvent,
    request: PetVoiceGuideFeatureRequest
  ): Promise<{ dispatched: boolean }> => {
    const petWindow = this.getAliveWindow(this.petWindow)
    const mainWindow = this.getAliveWindow(this.mainWindow)
    if (
      !this.petModActive ||
      !petWindow ||
      event.sender !== petWindow.webContents ||
      !mainWindow ||
      !request ||
      !PetVoiceGuideFeatures.has(request.feature)
    )
      return { dispatched: false }

    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
    typedIpc.renderer.send(mainWindow.webContents, IpcChannel.Onboarding_VoiceGuideFeature, request)
    return { dispatched: true }
  }

  /** 只允许宠物窗把有限的引导动作转给主窗口；不暴露任意 DOM 或脚本执行。 */
  private readonly handlePetControlOnboardingTour = async (
    event: Electron.IpcMainInvokeEvent,
    request: PetOnboardingTourCommandRequest
  ): Promise<{ dispatched: boolean }> => {
    const petWindow = this.getAliveWindow(this.petWindow)
    const mainWindow = this.getAliveWindow(this.mainWindow)
    const option = request?.option?.trim()
    if (
      !this.petModActive ||
      !petWindow ||
      event.sender !== petWindow.webContents ||
      !mainWindow ||
      !request ||
      !PetOnboardingTourActions.has(request.action) ||
      (request.action === 'choose' && (!option || option.length > 160))
    )
      return { dispatched: false }

    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
    typedIpc.renderer.send(mainWindow.webContents, IpcChannel.Onboarding_VoiceTourCommand, {
      action: request.action,
      option: toOptional(option),
    })
    return { dispatched: true }
  }

  /** 宠物窗只读获取主窗口最后发布的引导快照，用于先理解当前页面再主持提问。 */
  private readonly handlePetGetOnboardingTourContext = async (
    event: Electron.IpcMainInvokeEvent
  ): Promise<Nullable<PetOnboardingTourContext>> => {
    if (!this.petModActive) return null
    const petWindow = this.getAliveWindow(this.petWindow)
    if (!petWindow || event.sender !== petWindow.webContents) return null
    // 控制工具刚触发后给主窗口一次 React 提交与快照发布机会，避免读回上一页。
    await TimerScope.sleep(80, { label: 'pet.readOnboardingTourContext' })
    if (!this.petModActive) return null
    const context = this.petOnboardingTourContext
    return context
      ? {
          ...context,
          visibleOptions: [...context.visibleOptions],
          selectedOptions: [...context.selectedOptions],
          availableActions: [...context.availableActions],
        }
      : null
  }

  /** 只有主窗口能更新快照，且内容限制在有界的引导结构内。 */
  private readonly handleSetPetOnboardingTourContext = async (
    event: Electron.IpcMainInvokeEvent,
    context: Nullable<PetOnboardingTourContext>
  ): Promise<{ updated: boolean }> => {
    const mainWindow = this.getAliveWindow(this.mainWindow)
    if (!this.petModActive || !mainWindow || event.sender !== mainWindow.webContents)
      return { updated: false }
    if (isNull(context)) {
      this.petOnboardingTourContext = null
      return { updated: true }
    }
    if (!isPetOnboardingTourContext(context)) return { updated: false }
    this.petOnboardingTourContext = {
      ...context,
      visibleOptions: [...context.visibleOptions],
      selectedOptions: [...context.selectedOptions],
      availableActions: [...context.availableActions],
    }
    return { updated: true }
  }

  /** 语泡出现时向左上扩展窗口，收起后立即回到只覆盖猫本体的 96px 画布。 */
  private readonly handlePetSetExpanded = async (
    event: Electron.IpcMainInvokeEvent,
    expanded: boolean
  ): Promise<PetWindowResizeResult> => {
    const window = this.getAliveWindow(this.petWindow)
    if (
      !this.petModActive ||
      !window ||
      event.sender !== window.webContents ||
      this.petWindowExpanded === expanded
    )
      return { deltaX: 0, deltaY: 0 }

    const currentLayout = this.petWindowExpanded ? PetExpandedWindowLayout : PetCompactWindowLayout
    const nextLayout = expanded ? PetExpandedWindowLayout : PetCompactWindowLayout
    const bounds = window.getBounds()
    const display = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y })
    const nextBounds = {
      x: bounds.x + currentLayout.spriteOffset.x - nextLayout.spriteOffset.x,
      y: bounds.y + currentLayout.spriteOffset.y - nextLayout.spriteOffset.y,
      width: nextLayout.width,
      height: nextLayout.height,
    }
    nextBounds.x = Math.min(
      Math.max(nextBounds.x, display.workArea.x),
      display.workArea.x + display.workArea.width - nextBounds.width
    )
    nextBounds.y = Math.min(
      Math.max(nextBounds.y, display.workArea.y),
      display.workArea.y + display.workArea.height - nextBounds.height
    )
    window.setBounds(nextBounds, false)
    this.petWindowExpanded = expanded
    if (!expanded) {
      this.petWindowStateStore.write({
        x: nextBounds.x,
        y: nextBounds.y,
        layoutVersion: PetWindowLayoutVersion,
      })
    }
    return { deltaX: nextBounds.x - bounds.x, deltaY: nextBounds.y - bounds.y }
  }

  /** 只响应 renderer 的按住拖动帧；没有后台追踪器，停止发送后窗口立即停住。 */
  private readonly handlePetMove = (
    event: Electron.IpcMainEvent,
    position: { x: number; y: number }
  ): void => {
    const window = this.getAliveWindow(this.petWindow)
    if (
      !this.petModActive ||
      !window ||
      event.sender !== window.webContents ||
      !Number.isFinite(position?.x) ||
      !Number.isFinite(position?.y)
    )
      return

    const bounds = window.getBounds()
    const requested = { x: Math.round(position.x), y: Math.round(position.y) }
    const display = screen.getDisplayNearestPoint({
      x: requested.x + Math.floor(bounds.width / 2),
      y: requested.y + Math.floor(bounds.height / 2),
    })
    const x = Math.min(
      Math.max(requested.x, display.workArea.x),
      display.workArea.x + display.workArea.width - bounds.width
    )
    const y = Math.min(
      Math.max(requested.y, display.workArea.y),
      display.workArea.y + display.workArea.height - bounds.height
    )
    window.setPosition(x, y, false)
  }

  /** 透明窗只在猫与当前可见语泡上命中；其余画布把点击交还给下方应用。 */
  private readonly handlePetSetMousePassthrough = (
    event: Electron.IpcMainEvent,
    passthrough: boolean
  ): void => {
    const window = this.getAliveWindow(this.petWindow)
    if (!SupportsForwardedPetMouseMoves || !window || event.sender !== window.webContents) {
      event.returnValue = undefined
      return
    }

    if (passthrough) {
      window.setIgnoreMouseEvents(true, { forward: true })
    } else {
      window.setIgnoreMouseEvents(false)
    }
    // sendSync 必须在窗口命中状态真正切换后再解除 renderer 阻塞，消除快速点击竞态。
    event.returnValue = undefined
  }

  /** 桌宠管家回复推送：PetButlerService 经 desktopActions 调用；窗口已关则静默丢弃。 */
  public readonly sendPetChatReply = (event: PetChatReplyEvent): void => {
    if (!this.petModActive) return
    const window = this.getAliveWindow(this.petWindow)
    if (!window) return
    typedIpc.renderer.send(window.webContents, IpcChannel.Pet_ChatReply, event)
  }

  public readonly isPetWindowEnabled = (): boolean => this.petWindowStateStore.read().enabled

  /** 激活后恢复常驻选择；首次显式启用 Mod 时只弹一次 Mod 自身介绍。 */
  private readonly restoreOrIntroduceActivePetMod = async (): Promise<void> => {
    if (!this.petModActive || !this.petWindowAuthenticationReady) return
    const persisted = this.petWindowStateStore.read()
    if (persisted.enabled) {
      await this.openPetWindow({ locale: persisted.locale })
      return
    }
    if (!persisted.introduced) {
      await this.openPetWindow({ locale: persisted.locale, modIntroduction: true })
    }
  }

  /** hook 控制面 navigate_page 用的公开导航入口（路由已在 gateway 侧按白名单校验）。 */
  public readonly focusMainWindowAtPagePath = async (pagePath: string): Promise<void> =>
    this.focusMainWindowAtHash(pagePath)

  /** 单实例锁二次启动时：把已存在的主窗口恢复并前置（无存活窗口则重建）。 */
  public readonly focusMainWindow = async (): Promise<void> => {
    const window = await this.getOrCreateMainWindow()
    this.openWindow(window)
  }

  /** 把主窗口切到指定 hash 路由，并确保窗口可见、聚焦。 */
  private async focusMainWindowAtHash(pagePath: string): Promise<void> {
    const window = await this.getOrCreateMainWindow()

    try {
      await window.webContents.executeJavaScript(
        `window.location.hash = ${JSON.stringify(pagePath)}`,
        true
      )
    } catch (error) {
      this.log.caught('main window page navigation failed', error)
    }

    if (window.isMinimized()) {
      window.restore()
    }
    if (!window.isVisible()) {
      window.show()
    }
    window.focus()
  }

  /** 控制新窗口打开策略：只允许两个固定的内部 portal 弹窗，其余 URL 交给系统浏览器。 */
  private configureExternalNavigation(window: BrowserWindow): void {
    window.webContents.on('did-create-window', (childWindow, details) => {
      if (resolveInternalPopoutWindowKind(details) !== 'command-console') return

      const ownerWebContentsId = window.webContents.id
      this.commandConsoleWindows.set(ownerWebContentsId, childWindow)
      childWindow.once('closed', () => {
        if (this.commandConsoleWindows.get(ownerWebContentsId) === childWindow) {
          this.commandConsoleWindows.delete(ownerWebContentsId)
        }
      })
    })

    window.webContents.setWindowOpenHandler((details) => {
      const internalPopoutKind = resolveInternalPopoutWindowKind(details)

      if (internalPopoutKind)
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.createWindowOptions(
            this.getInternalPopoutWindowOptions(internalPopoutKind),
            { includePreload: false }
          ),
        }

      void shell.openExternal(details.url)
      return { action: 'deny' }
    })
  }

  /** portal 子窗只负责展示父 renderer 的 React 子树，不加载 preload 或第二套应用运行时。 */
  private getInternalPopoutWindowOptions(
    kind: InternalPopoutWindowKind
  ): Electron.BrowserWindowConstructorOptions {
    const windowOptions =
      kind === 'command-console'
        ? {
            width: 720,
            height: 600,
            minWidth: 480,
            minHeight: 320,
            title: 'Console',
          }
        : {
            width: 480,
            height: 720,
            minWidth: 360,
            minHeight: 420,
            title: 'Current session chat',
          }

    return {
      ...windowOptions,
      show: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    }
  }

  /** 收紧 webview 权限，禁止外部页面携带 preload/node 权限进入 renderer。 */
  private configureEmbeddedWebviews(window: BrowserWindow): void {
    window.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      const src = params.src
      if (src && src !== 'about:blank') {
        event.preventDefault()
        this.log.warn('blocked unexpected embedded browser initial src', { src })
        return
      }

      delete webPreferences.preload
      webPreferences.nodeIntegration = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      webPreferences.javascript = true
    })
  }

  /** 开发环境加载 Vite dev server，生产环境加载构建后的 renderer/index.html。 */
  private async loadRendererRoute(window: BrowserWindow, route?: string): Promise<void> {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      const url = route
        ? `${process.env['ELECTRON_RENDERER_URL']}#${route}`
        : process.env['ELECTRON_RENDERER_URL']
      await window.loadURL(url)
      return
    }

    await window.loadFile(
      join(__dirname, '../renderer/index.html'),
      optionalWhenLazy(route, () => ({ hash: route! }))
    )
  }

  /** 使用 electron-vite 托管后的 PNG 作为系统窗口图标。 */
  private getApplicationIcon(): Electron.NativeImage {
    this.applicationIcon ||= nativeImage.createFromPath(ApplicationIconPath)
    return this.applicationIcon
  }

  /** 统一处理窗口快捷键：生产禁用刷新，开发支持 F12 开关 DevTools。 */
  private watchWindowShortcuts(window: BrowserWindow): void {
    const { webContents } = window

    webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return

      if (!is.dev) {
        const isDevToolsShortcut =
          input.code === 'F12' ||
          (input.code === 'KeyI' && ((input.control && input.shift) || (input.meta && input.alt)))
        if (isDevToolsShortcut) {
          event.preventDefault()
          return
        }
        if (input.code === 'KeyR' && (input.control || input.meta)) {
          event.preventDefault()
        }
        return
      }

      if (input.code === 'F12') {
        event.preventDefault()
        if (webContents.isDevToolsOpened()) {
          webContents.closeDevTools()
        } else {
          webContents.openDevTools({ mode: 'right' })
        }
      }
    })
  }

  private openWindow(window: BrowserWindow): void {
    if (window.isMinimized()) {
      window.restore()
    }
    if (!window.isVisible()) {
      window.show()
    }
    window.focus()
  }

  /** 顶栏重复点击命令台时恢复并前置既有子窗；不创建第二份运行时。 */
  private readonly handleFocusCommandConsoleWindow = (
    event: Electron.IpcMainInvokeEvent
  ): boolean => {
    const window = this.commandConsoleWindows.get(event.sender.id)
    if (!window || window.isDestroyed()) return false

    this.openWindow(window)
    return true
  }

  /** 每个新 BrowserWindow 都会安装同一套快捷键规则。 */
  private readonly handleBrowserWindowCreated = (
    _: Electron.Event,
    window: BrowserWindow
  ): void => {
    this.watchWindowShortcuts(window)
    if (!is.dev) {
      // 防御性兜底：即使未来某个窗口绕过统一 options，也不允许生产 DevTools 常驻。
      window.webContents.on('devtools-opened', () => window.webContents.closeDevTools())
    }
  }

  /** macOS Dock 激活但没有窗口时需要重新拉起主窗口。 */
  private readonly handleAppActivate = (): void => {
    if (isEmpty(BrowserWindow.getAllWindows())) {
      void this.createMainWindow().catch((error) => {
        this.log.caught('main window recreate failed', error)
      })
    }
  }

  /** 侧边栏按钮按 lane 独立切换原生画中画窗口；多个 lane 可以同时存在。 */
  private readonly handleToggleBrowserPreviewWindow = async (
    event: Electron.IpcMainInvokeEvent,
    request: AppBrowserPreviewWindowRequest
  ): Promise<boolean> => {
    const target = this.normalizeBrowserPreviewWindowTarget(request)
    if (!target) return false

    const key = this.getBrowserPreviewWindowKey(target)
    const existing = this.browserPreviewWindows.get(key)
    if (existing && !existing.window.isDestroyed()) {
      if (existing.window.isVisible()) {
        existing.window.hide()
        this.notifyBrowserPreviewWindowsChanged()
        return false
      }

      this.presentBrowserPreviewWindow(existing)
      this.notifyBrowserPreviewWindowsChanged()
      return true
    }

    const ownerWindow = BrowserWindow.fromWebContents(event.sender)
    try {
      await this.showBrowserPreviewWindow({ target, ownerWindow })
      return true
    } catch (error) {
      const incomplete = this.browserPreviewWindows.get(key)
      if (incomplete && !incomplete.window.isDestroyed()) incomplete.window.close()
      this.log.caught('browser preview window creation failed', error)
      throw error
    }
  }

  private readonly handleGetBrowserPreviewWindows = (): AppBrowserPreviewWindowIdentity[] =>
    this.getBrowserPreviewWindowIdentities()

  /** 关闭请求只接受来自已登记观察窗自身的 webContents，避免误关主窗口。 */
  private readonly handleCloseBrowserPreviewWindow = (
    event: Electron.IpcMainInvokeEvent
  ): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (record && !record.window.isDestroyed()) record.window.close()
  }

  /** 首帧返回真实 viewport 后锁定原生 resize 比例，chrome 高度不计入网页比例。 */
  private readonly handleSetBrowserPreviewAspectRatio = (
    event: Electron.IpcMainInvokeEvent,
    requestedAspectRatio: number
  ): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (!record || !Number.isFinite(requestedAspectRatio)) return

    const aspectRatio = normalizeBrowserPreviewAspectRatio(requestedAspectRatio)
    if (record.aspectRatio && Math.abs(record.aspectRatio - aspectRatio) < 0.005) return
    record.aspectRatio = aspectRatio

    const currentBounds = record.window.getBounds()
    const display = screen.getDisplayMatching(currentBounds)
    const minimumSize = computeBrowserPreviewWindowMinimumSize({
      workArea: display.workArea,
      aspectRatio,
    })
    const nextBounds = fitBrowserPreviewWindowToAspectRatio({
      bounds: currentBounds,
      workArea: display.workArea,
      aspectRatio,
    })
    record.window.setMinimumSize(minimumSize.width, minimumSize.height)
    record.window.setAspectRatio(aspectRatio, {
      width: 0,
      height: BrowserPreviewWindowChromeHeight,
    })
    record.window.setBounds(nextBounds, process.platform === 'darwin')
  }

  /** 整窗手动拖拽开始时显式激活，确保多个画中画按最后点击顺序叠放。 */
  private readonly handleActivateBrowserPreviewWindow = (
    event: Electron.IpcMainEvent
  ): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (!record || record.window.isDestroyed()) return
    record.window.focus()
    this.promoteBrowserPreviewWindow(record.window)
  }

  /** renderer 只发送每帧最新位置；主进程直接移动原生窗口，不使用动画。 */
  private readonly handleMoveBrowserPreviewWindow = (
    event: Electron.IpcMainEvent,
    position: { x: number; y: number }
  ): void => {
    const record = this.findBrowserPreviewWindowByWebContents(event.sender)
    if (
      !record ||
      record.window.isDestroyed() ||
      !Number.isFinite(position?.x) ||
      !Number.isFinite(position?.y)
    )
      return

    record.window.setPosition(Math.round(position.x), Math.round(position.y), false)
  }

  /** renderer 请求打开聊天页时复用主窗口并切到 /chat。 */
  private readonly handleOpenChatWindow = async (): Promise<void> => {
    await this.focusMainWindowAtHash('/chat')
  }

  /** renderer 请求打开主窗口设置页，支持设置页内部 deep link。 */
  private readonly handleOpenSettingsWindow = async (
    _event: Electron.IpcMainInvokeEvent,
    request?: AppOpenSettingsWindowRequest
  ): Promise<void> => {
    await this.focusMainWindowAtHash(
      buildMainSettingsWindowRoute({
        tab: request?.tab,
        focus: request?.focus,
        request: request?.request ?? Date.now(),
      })
    )
  }
}

export { MainWindowManager }
