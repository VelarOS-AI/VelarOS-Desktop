import { join } from 'node:path'

import { is } from '@electron-toolkit/utils'
import { app, BrowserWindow, Menu, nativeImage, screen, shell } from 'electron'

import { isArray, isBlank, isEmpty,isFiniteNumber, isFunction, isNull, isObject, isPresent, isString, Log, toNullable, toOptional } from '@velaros/core'
import { WORKBENCH_DESKTOP_VIEWPORT } from '@velaros/core/constants/workbenchViewport'
import { AppError } from '@velaros/core/error'
import type {
  AppOpenFileHistoryWindowRequest,
  AppOpenWorkbenchWindowRequest,
} from '@velaros/core/types'
import { isScheduledTaskSessionId } from '@velaros/core/types'
import { optionalWhen, optionalWhenLazy } from '@velaros/core/utils/optionalWhen'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import {
  type AppCrewBrowserPreviewWindowIdentity,
  type AppCrewBrowserPreviewWindowRequest,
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

import { BrowserChatPopoutWindowFrameName } from '@shared/constants/windows'

import productionAppIconPath from '../../renderer/public/velaros-icon.png?asset'
import developmentAppIconPath from '../../renderer/public/velaros-icon-dev.png?asset'
import { typedIpc } from '../ipc/TypedIpc'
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

interface CrewBrowserPreviewWindowRecord {
  target: AppCrewBrowserPreviewWindowRequest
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
  'workbench',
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
  private readonly DEFAULT_AUX_WINDOW_SIZE = { width: 1040, height: 720 } as const
  private readonly DEFAULT_WORKSPACE_WINDOW_SIZE = this.DEFAULT_AUX_WINDOW_SIZE

  private readonly log = Log.tag('MainWindow')
  /** 默认聊天/设置/Workbench 容器窗口。 */
  private mainWindow: Nullable<BrowserWindow> = null
  /** Standalone Workbench 窗口按 projectId 复用，避免同项目打开多个编辑器窗口。 */
  private workbenchWindows = new Map<string, BrowserWindow>()
  /** 文件历史窗口按 项目根+文件路径 复用，避免同一文件打开多个历史窗口。 */
  private fileHistoryWindows = new Map<string, BrowserWindow>()
  /** Browser 子 Agent 的只读观察窗；每条 lane 独立存在，允许错位叠放和自由切层。 */
  private crewBrowserPreviewWindows = new Map<string, CrewBrowserPreviewWindowRecord>()
  /** 独立 Light 文件窗口；所有非 Workbench 文件打开都汇入这个窗口的 tab。 */
  private lightWindow: Nullable<BrowserWindow> = null
  private petWindow: Nullable<BrowserWindow> = null
  private petWindowExpanded = false
  /** 主窗口发布的当前引导文案快照；宠物窗只能读取，不能注入或改写。 */
  private petOnboardingTourContext: Nullable<PetOnboardingTourContext> = null
  /** 登录门禁默认关闭；只有主窗口确认账号就绪后才允许创建独立宠物窗。 */
  private petWindowAuthenticationReady = false

  private readonly petWindowStateStore = new PetWindowStateStore(
    join(app.getPath('userData'), 'pet-window.json')
  )

  /** Light 窗口当前已请求打开的文件列表；renderer 初次加载时用它恢复 tab。 */
  private lightWindowFilePaths: Set<string> = new Set()
  /** 应用图标按进程缓存，避免每次创建窗口都重复解码图片。 */
  private applicationIcon: Nullable<Electron.NativeImage> = null

  constructor(private readonly options: MainWindowManagerOptions = {}) {}

  /** 注册窗口相关 IPC handler。 */
  public registerIpcHandlers(): void {
    typedIpc.main.handle(IpcChannel.App_OpenChatWindow, this.handleOpenChatWindow)
    typedIpc.main.handle(IpcChannel.App_OpenSettingsWindow, this.handleOpenSettingsWindow)
    typedIpc.main.handle(IpcChannel.App_OpenWorkbenchWindow, this.handleOpenWorkbenchWindow)
    typedIpc.main.handle(IpcChannel.App_OpenFileHistoryWindow, this.handleOpenFileHistoryWindow)
    typedIpc.main.handle(IpcChannel.App_GetLightOpenFiles, this.handleGetLightOpenFiles)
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
      IpcChannel.App_ToggleCrewBrowserPreviewWindow,
      this.handleToggleCrewBrowserPreviewWindow
    )
    typedIpc.main.handle(
      IpcChannel.App_GetCrewBrowserPreviewWindows,
      this.handleGetCrewBrowserPreviewWindows
    )
    typedIpc.main.handle(
      IpcChannel.App_CloseCrewBrowserPreviewWindow,
      this.handleCloseCrewBrowserPreviewWindow
    )
    typedIpc.main.handle(
      IpcChannel.App_SetCrewBrowserPreviewAspectRatio,
      this.handleSetCrewBrowserPreviewAspectRatio
    )
    typedIpc.main.on(
      IpcChannel.App_ActivateCrewBrowserPreviewWindow,
      this.handleActivateCrewBrowserPreviewWindow
    )
    typedIpc.main.on(
      IpcChannel.App_MoveCrewBrowserPreviewWindow,
      this.handleMoveCrewBrowserPreviewWindow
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
          this.mainWindow = window
        },
        onClosed: (window) => {
          if (this.mainWindow === window) {
            this.mainWindow = null
            this.closeAllCrewBrowserPreviewWindows()
            this.options.onMainWindowClosed?.()
          }
        },
      },
      { useSystemSidebarMaterial: true }
    )
  }

  /** 系统 openPath 默认落到独立 Light 窗口；已存在则追加/激活同一窗口的 tab。 */
  public readonly openLightPath = async (path: string): Promise<void> => {
    this.lightWindowFilePaths.add(path)

    const window = await this.getOrCreateLightWindow()
    this.openWindow(window)

    if (this.getAliveWindow(this.lightWindow) && !window.webContents.isLoadingMainFrame()) {
      typedIpc.renderer.send(window.webContents, IpcChannel.App_LightOpenFile, path)
    }
  }

  /** Workbench 独立窗口标题优先使用项目名，没有项目名时使用默认标题。 */
  private getWorkbenchWindowTitle(projectName?: LooseOptional<string>): string {
    return projectName || 'VelarOS Workbench'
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

  /** 为指定项目或临时 workspace root 创建 standalone Workbench 窗口。 */
  private async createWorkbenchWindow(
    windowKey: string,
    projectName: LooseOptional<string>,
    route: {
      projectId?: LooseOptional<string>
      projectRootPath?: LooseOptional<string>
      registerProject?: boolean
    }
  ): Promise<BrowserWindow> {
    const rendererRoute = this.getWorkbenchRendererRoute(route)

    return this.createManagedWindow({
      ...this.DEFAULT_WORKSPACE_WINDOW_SIZE,
      minWidth: WORKBENCH_DESKTOP_VIEWPORT.minWidth,
      minHeight: WORKBENCH_DESKTOP_VIEWPORT.minHeight,
      title: this.getWorkbenchWindowTitle(projectName),
      webPreferences: {
        webviewTag: true,
      },
      allowEmbeddedWebviews: true,
      rendererRoute,
      onCreated: (window) => this.workbenchWindows.set(windowKey, window),
      onClosed: () => this.workbenchWindows.delete(windowKey),
    })
  }

  /** 创建独立 Light 文件窗口。 */
  private async createLightWindow(): Promise<BrowserWindow> {
    return this.createManagedWindow({
      ...this.DEFAULT_AUX_WINDOW_SIZE,
      minWidth: 720,
      minHeight: 480,
      title: 'VelarOS Light',
      webPreferences: {
        webviewTag: false,
      },
      rendererRoute: '/light',
      onCreated: (window) => {
        this.lightWindow = window
      },
      onClosed: (window) => {
        if (this.lightWindow === window) {
          this.lightWindow = null
          this.lightWindowFilePaths.clear()
        }
      },
    })
  }

  private getCrewBrowserPreviewWindowKey(target: AppCrewBrowserPreviewWindowIdentity): string {
    return `${target.parentCrewSessionId}\u0000${target.instanceId}`
  }

  private normalizeCrewBrowserPreviewWindowTarget(
    request: LooseOptional<AppCrewBrowserPreviewWindowRequest>
  ): Nullable<AppCrewBrowserPreviewWindowRequest> {
    const parentCrewSessionId = request?.parentCrewSessionId?.trim()
    const instanceId = request?.instanceId?.trim()
    const title = request?.title?.trim().slice(0, 160)
    if (
      !parentCrewSessionId ||
      !instanceId ||
      !title ||
      isScheduledTaskSessionId(parentCrewSessionId) ||
      parentCrewSessionId.length > 200 ||
      instanceId.length > 200
    )
      return null

    return {
      parentCrewSessionId,
      instanceId,
      title,
      locale: request?.locale === 'en-US' ? 'en-US' : 'zh-CN',
    }
  }

  private getCrewBrowserPreviewWindowRoute(target: AppCrewBrowserPreviewWindowRequest): string {
    const searchParams = new URLSearchParams({
      parentCrewSessionId: target.parentCrewSessionId,
      instanceId: target.instanceId,
      title: target.title,
      locale: target.locale,
    })
    return `/browser-preview?${searchParams.toString()}`
  }

  private getCrewBrowserPreviewWindowIdentities(): AppCrewBrowserPreviewWindowIdentity[] {
    return [...this.crewBrowserPreviewWindows.values()].flatMap(({ target, window }) =>
      window.isVisible()
        ? [
            {
              parentCrewSessionId: target.parentCrewSessionId,
              instanceId: target.instanceId,
            },
          ]
        : []
    )
  }

  private notifyCrewBrowserPreviewWindowsChanged(): void {
    const identities = this.getCrewBrowserPreviewWindowIdentities()
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed()) continue
      try {
        typedIpc.renderer.send(
          window.webContents,
          IpcChannel.App_CrewBrowserPreviewWindowsChanged,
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
  private presentCrewBrowserPreviewWindow(record: CrewBrowserPreviewWindowRecord): void {
    if (record.window.isDestroyed()) return
    if (record.window.isMinimized()) record.window.restore()
    if (!record.window.isVisible()) {
      if (process.platform === 'darwin') record.window.showInactive()
      else record.window.show()
    }
    this.promoteCrewBrowserPreviewWindow(record.window)
  }

  /** 同级画中画用相对层级排序，避免 moveTop 在 macOS floating level 内不生效。 */
  private promoteCrewBrowserPreviewWindow(window: BrowserWindow): void {
    if (window.isDestroyed()) return
    const level = process.platform === 'darwin' ? 'floating' : 'normal'
    for (const record of this.crewBrowserPreviewWindows.values()) {
      if (record.window.isDestroyed()) continue
      record.window.setAlwaysOnTop(true, level, record.window === window ? 1 : 0)
    }
    window.moveTop()
  }

  private async createCrewBrowserPreviewWindow(
    target: AppCrewBrowserPreviewWindowRequest,
    ownerWindow: Nullable<BrowserWindow>
  ): Promise<BrowserWindow> {
    const key = this.getCrewBrowserPreviewWindowKey(target)
    const display = ownerWindow
      ? screen.getDisplayMatching(ownerWindow.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const bounds = computeBrowserPreviewWindowBounds(
      display.workArea,
      this.crewBrowserPreviewWindows.size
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
      rendererRoute: this.getCrewBrowserPreviewWindowRoute(target),
      onCreated: (window) => {
        const record: CrewBrowserPreviewWindowRecord = {
          target,
          window,
          aspectRatio: null,
        }
        this.crewBrowserPreviewWindows.set(key, record)
        if (process.platform === 'darwin') {
          window.setWindowButtonVisibility(false)
          window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
        }
        this.promoteCrewBrowserPreviewWindow(window)
        // 同级 always-on-top 窗口按最近点击重新排序，点击哪个就把哪个提到最前。
        window.on('focus', () => {
          if (window.isDestroyed()) return
          this.promoteCrewBrowserPreviewWindow(window)
        })
        this.notifyCrewBrowserPreviewWindowsChanged()
      },
      onClosed: (window) => {
        const current = this.crewBrowserPreviewWindows.get(key)
        if (current?.window !== window) return
        this.crewBrowserPreviewWindows.delete(key)
        this.notifyCrewBrowserPreviewWindowsChanged()
      },
    })
  }

  /**
   * Hooks/自动化使用的幂等显示入口。它只负责拉起原生独立窗口，不切换 lane 运行态；
   * 同一 parent session + instance 已存在时复用，避免重复创建悬浮窗。
   */
  public readonly showCrewBrowserPreviewWindow = async (input: {
    target: AppCrewBrowserPreviewWindowRequest
    ownerWindow?: LooseOptional<BrowserWindow>
  }): Promise<{
    windowId: number
    visible: boolean
    alwaysOnTop: boolean
    movable: boolean
    resizable: boolean
    bounds: Electron.Rectangle
  }> => {
    const target = this.normalizeCrewBrowserPreviewWindowTarget(input.target)
    if (!target) {
      throw new AppError('VALIDATION', 'Invalid browser picture-in-picture target.')
    }

    const key = this.getCrewBrowserPreviewWindowKey(target)
    let record = this.crewBrowserPreviewWindows.get(key)
    if (!record || record.window.isDestroyed()) {
      const window = await this.createCrewBrowserPreviewWindow(
        target,
        this.getAliveWindow(input.ownerWindow) ?? this.getAliveWindow(this.mainWindow)
      )
      record = this.crewBrowserPreviewWindows.get(key)
      if (!record || record.window !== window) {
        throw new AppError('INVARIANT', 'Browser picture-in-picture window was not registered.')
      }
    }

    this.presentCrewBrowserPreviewWindow(record)
    this.notifyCrewBrowserPreviewWindowsChanged()
    this.log.info('browser picture-in-picture window shown', {
      parentCrewSessionId: target.parentCrewSessionId,
      instanceId: target.instanceId,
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

  private closeAllCrewBrowserPreviewWindows(): void {
    for (const record of [...this.crewBrowserPreviewWindows.values()]) {
      if (!record.window.isDestroyed()) record.window.close()
    }
  }

  private findCrewBrowserPreviewWindowByWebContents(
    webContents: Electron.WebContents
  ): Nullable<CrewBrowserPreviewWindowRecord> {
    return toNullable(
      [...this.crewBrowserPreviewWindows.values()].find(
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

  /** Light 文件窗口按应用维度复用，后续文件都追加为 tab。 */
  private async getOrCreateLightWindow(): Promise<BrowserWindow> {
    return this.getOrCreateWindow(this.lightWindow, () => this.createLightWindow())
  }

  private async getOrCreateWorkbenchWindow(
    windowKey: string,
    projectName: LooseOptional<string>,
    route: {
      projectId?: LooseOptional<string>
      projectRootPath?: LooseOptional<string>
      registerProject?: boolean
    }
  ): Promise<BrowserWindow> {
    const window = this.getAliveWindow(this.workbenchWindows.get(windowKey))
    if (window) {
      window.setTitle(this.getWorkbenchWindowTitle(projectName))
      return window
    }

    return this.createWorkbenchWindow(windowKey, projectName, route)
  }

  /**
   * 桌面宠物窗口：无边框透明置顶小窗，独立活在桌面上（主窗口最小化也在）。
   * 单实例；重复打开即前置。窗口位置固定，不跟随光标也不自动漫游。
   */
  public readonly openPetWindow = async (request?: AppOpenPetWindowRequest): Promise<void> => {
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
    window.setAlwaysOnTop(true, 'floating')
    this.petWindow = window
    this.petWindowExpanded = false
    if (SupportsForwardedPetMouseMoves) {
      // 默认让整块透明画布穿透；renderer 在猫或可见语泡下方时再临时接管鼠标。
      window.setIgnoreMouseEvents(true, { forward: true })
    }
    this.petWindowStateStore.write({
      enabled: true,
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
    await this.restorePetWindowIfEnabled()
  }

  /** 收回宠物（用户主动）：关窗并关掉跨启动常驻。 */
  private readonly handlePetDismiss = async (): Promise<void> => {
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
    if (!window || event.sender !== window.webContents || isBlank(dismissLabel)) return

    Menu.buildFromTemplate([
      {
        label: dismissLabel,
        click: () => void this.handlePetDismiss(),
      },
    ]).popup({ window })
  }

  /** 设置页开关读取当前常驻状态（窗口活着即视为开）。 */
  private readonly handlePetGetState = async (): Promise<{ enabled: boolean }> => {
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
    const petWindow = this.getAliveWindow(this.petWindow)
    if (!petWindow || event.sender !== petWindow.webContents) return null
    // 控制工具刚触发后给主窗口一次 React 提交与快照发布机会，避免读回上一页。
    await TimerScope.sleep(80, { label: 'pet.readOnboardingTourContext' })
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
    if (!mainWindow || event.sender !== mainWindow.webContents) return { updated: false }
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
    if (!window || event.sender !== window.webContents || this.petWindowExpanded === expanded)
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
    const window = this.getAliveWindow(this.petWindow)
    if (!window) return
    typedIpc.renderer.send(window.webContents, IpcChannel.Pet_ChatReply, event)
  }

  public readonly isPetWindowEnabled = (): boolean => this.petWindowStateStore.read().enabled

  /** 登录就绪后按持久化开关恢复宠物；读取本身不会改写用户的常驻选择。 */
  public readonly restorePetWindowIfEnabled = async (): Promise<void> => {
    const persisted = this.petWindowStateStore.read()
    if (!persisted.enabled) return
    await this.openPetWindow({ locale: persisted.locale })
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

  /** 控制新窗口打开策略：只允许内部聊天弹窗，其余 URL 交给系统浏览器。 */
  private configureExternalNavigation(window: BrowserWindow): void {
    window.webContents.setWindowOpenHandler((details) => {
      const isChatPopout =
        details.frameName === BrowserChatPopoutWindowFrameName && details.url === 'about:blank'

      if (isChatPopout)
        return {
          action: 'allow',
          overrideBrowserWindowOptions: this.createWindowOptions(
            {
              width: 480,
              height: 720,
              minWidth: 360,
              minHeight: 420,
              show: true,
              title: 'Current session chat',
              webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                backgroundThrottling: false,
              },
            },
            { includePreload: false }
          ),
        }

      void shell.openExternal(details.url)
      return { action: 'deny' }
    })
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

  /** Standalone Workbench 通过 hash query 携带项目 ID 或临时 root，使 renderer 直接进入目标项目。 */
  private getWorkbenchRendererRoute({
    projectId,
    projectRootPath,
    registerProject,
  }: {
    projectId?: LooseOptional<string>
    projectRootPath?: LooseOptional<string>
    registerProject?: boolean
  }): string {
    const searchParams = new URLSearchParams({ standalone: '1' })
    if (projectId) searchParams.set('projectId', projectId)
    if (projectRootPath) searchParams.set('projectRootPath', projectRootPath)
    // hook 发起的项目窗口要求把项目正式注册进项目工作区（非 transient）。
    if (registerProject) searchParams.set('registerProject', '1')

    return `/workbench?${searchParams.toString()}`
  }

  /** 按项目根匹配已打开的 standalone Workbench 窗口（URL 携带 projectRootPath 时可命中）。 */
  public readonly findWorkbenchWindowByRootPath = (
    projectRootPath: string
  ): Nullable<BrowserWindow> => {
    const normalizedRoot = projectRootPath.trim()
    if (!normalizedRoot) return null

    const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
    return toNullable(
      windows.find((window) => {
        const rendererUrlText = window.webContents.getURL()
        if (!URL.canParse(rendererUrlText)) return false

        const routeText = new URL(rendererUrlText).hash.slice(1)
        if (!URL.canParse(routeText, 'http://velaros.local')) return false

        const route = new URL(routeText, 'http://velaros.local')
        return (
          route.pathname === '/workbench' &&
          route.searchParams.get('projectRootPath')?.trim() === normalizedRoot
        )
      })
    )
  }

  /**
   * hook 发起 workbench 任务的窗口先行入口：复用同项目根窗口，否则创建
   * 带 registerProject 标记的 standalone 窗口，并恢复/聚焦到前台。
   */
  public readonly openWorkbenchWindowForRoot = async (input: {
    projectRootPath: string
    projectName?: LooseOptional<string>
  }): Promise<BrowserWindow> => {
    const projectRootPath = input.projectRootPath.trim()
    const existing = this.findWorkbenchWindowByRootPath(projectRootPath)
    const window =
      existing ??
      (await this.getOrCreateWorkbenchWindow(
        `workspace-root:${projectRootPath}`,
        input.projectName,
        { projectRootPath, registerProject: true }
      ))
    this.openWindow(window)
    return window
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

  /** Light renderer 初次挂载时拉取主进程已收集的打开文件列表。 */
  private readonly handleGetLightOpenFiles = (): string[] => [...this.lightWindowFilePaths]

  /** 侧边栏按钮按 lane 独立切换原生画中画窗口；多个 lane 可以同时存在。 */
  private readonly handleToggleCrewBrowserPreviewWindow = async (
    event: Electron.IpcMainInvokeEvent,
    request: AppCrewBrowserPreviewWindowRequest
  ): Promise<boolean> => {
    const target = this.normalizeCrewBrowserPreviewWindowTarget(request)
    if (!target) return false

    const key = this.getCrewBrowserPreviewWindowKey(target)
    const existing = this.crewBrowserPreviewWindows.get(key)
    if (existing && !existing.window.isDestroyed()) {
      if (existing.window.isVisible()) {
        existing.window.hide()
        this.notifyCrewBrowserPreviewWindowsChanged()
        return false
      }

      this.presentCrewBrowserPreviewWindow(existing)
      this.notifyCrewBrowserPreviewWindowsChanged()
      return true
    }

    const ownerWindow = BrowserWindow.fromWebContents(event.sender)
    try {
      await this.showCrewBrowserPreviewWindow({ target, ownerWindow })
      return true
    } catch (error) {
      const incomplete = this.crewBrowserPreviewWindows.get(key)
      if (incomplete && !incomplete.window.isDestroyed()) incomplete.window.close()
      this.log.caught('browser preview window creation failed', error)
      throw error
    }
  }

  private readonly handleGetCrewBrowserPreviewWindows = (): AppCrewBrowserPreviewWindowIdentity[] =>
    this.getCrewBrowserPreviewWindowIdentities()

  /** 关闭请求只接受来自已登记观察窗自身的 webContents，避免误关主窗口。 */
  private readonly handleCloseCrewBrowserPreviewWindow = (
    event: Electron.IpcMainInvokeEvent
  ): void => {
    const record = this.findCrewBrowserPreviewWindowByWebContents(event.sender)
    if (record && !record.window.isDestroyed()) record.window.close()
  }

  /** 首帧返回真实 viewport 后锁定原生 resize 比例，chrome 高度不计入网页比例。 */
  private readonly handleSetCrewBrowserPreviewAspectRatio = (
    event: Electron.IpcMainInvokeEvent,
    requestedAspectRatio: number
  ): void => {
    const record = this.findCrewBrowserPreviewWindowByWebContents(event.sender)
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
  private readonly handleActivateCrewBrowserPreviewWindow = (
    event: Electron.IpcMainEvent
  ): void => {
    const record = this.findCrewBrowserPreviewWindowByWebContents(event.sender)
    if (!record || record.window.isDestroyed()) return
    record.window.focus()
    this.promoteCrewBrowserPreviewWindow(record.window)
  }

  /** renderer 只发送每帧最新位置；主进程直接移动原生窗口，不使用动画。 */
  private readonly handleMoveCrewBrowserPreviewWindow = (
    event: Electron.IpcMainEvent,
    position: { x: number; y: number }
  ): void => {
    const record = this.findCrewBrowserPreviewWindowByWebContents(event.sender)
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

  /** 文件历史 hash 路由：携带 会话/项目根/文件路径/模式，让 renderer 直接进入目标视图。 */
  private getFileHistoryRendererRoute(request: AppOpenFileHistoryWindowRequest): string {
    const searchParams = new URLSearchParams({
      projectRoot: request.projectRoot,
      path: request.path,
      mode: request.mode,
    })
    const sessionId = request.sessionId?.trim()
    if (sessionId) searchParams.set('sessionId', sessionId)

    return `/file-history?${searchParams.toString()}`
  }

  /** 为单个文件创建/复用独立的历史窗口；复用时切到新的 hash 路由并聚焦。 */
  private async openFileHistoryWindowFor(request: AppOpenFileHistoryWindowRequest): Promise<void> {
    const windowKey = `${request.projectRoot}\u0000${request.path}`
    const rendererRoute = this.getFileHistoryRendererRoute(request)
    const existing = this.getAliveWindow(this.fileHistoryWindows.get(windowKey))

    if (existing) {
      try {
        await existing.webContents.executeJavaScript(
          `window.location.hash = ${JSON.stringify(rendererRoute)}`,
          true
        )
      } catch (error) {
        this.log.caught('file history window navigation failed', error)
      }
      this.openWindow(existing)
      return
    }

    const window = await this.createManagedWindow({
      ...this.DEFAULT_AUX_WINDOW_SIZE,
      minWidth: 720,
      minHeight: 460,
      title: 'VelarOS History',
      rendererRoute,
      onCreated: (created) => this.fileHistoryWindows.set(windowKey, created),
      onClosed: (closed) => {
        if (this.fileHistoryWindows.get(windowKey) === closed) {
          this.fileHistoryWindows.delete(windowKey)
        }
      },
    })
    this.openWindow(window)
  }

  /** renderer 请求打开 Workbench：有 projectId 走独立窗口，没有则回主窗口 Workbench 页。 */
  private readonly handleOpenWorkbenchWindow = async (
    _event: Electron.IpcMainInvokeEvent,
    request?: LooseOptional<AppOpenWorkbenchWindowRequest>
  ): Promise<void> => {
    const projectId = request?.projectId?.trim() || null
    const projectRootPath = request?.projectRootPath?.trim() || null
    const projectName = request?.projectName

    if (!projectId && !projectRootPath) {
      await this.focusMainWindowAtHash('/workbench')
      return
    }

    const windowKey = projectId ?? `workspace-root:${projectRootPath}`
    const window = await this.getOrCreateWorkbenchWindow(windowKey, projectName, {
      projectId,
      projectRootPath,
    })
    this.openWindow(window)
  }

  /** renderer 请求打开某个文件的历史：始终走独立、可自由拖拽的窗口。 */
  private readonly handleOpenFileHistoryWindow = async (
    _event: Electron.IpcMainInvokeEvent,
    request: AppOpenFileHistoryWindowRequest
  ): Promise<void> => {
    const projectRoot = request?.projectRoot?.trim()
    const path = request?.path?.trim()
    if (!projectRoot || !path) return

    await this.openFileHistoryWindowFor({
      sessionId: request.sessionId,
      projectRoot,
      path,
      mode: request.mode === 'git' ? 'git' : 'local',
    })
  }
}

export { MainWindowManager }
