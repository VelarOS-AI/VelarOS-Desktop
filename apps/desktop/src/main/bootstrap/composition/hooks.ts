import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BrowserWindow } from 'electron'

import { appResourceRuntime, isEmpty, isNonBlankString, toNullable, toOptional } from '@velaros/core'
import { isAppResourcePluginId } from '@velaros/core/constants/appResourcePlugins'
import { resolveWorkspaceSpaceKind } from '@velaros/core/constants/typedFieldAsserts'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type { UserActionCardResult } from '@velaros/core/types'
import { buildMainSettingsWindowRoute, IpcChannel } from '@velaros/ipc'

import type { ChatService } from '../../chat/Service'
import type { ConfigService } from '../../config/Service'
import { velarHookBridgePing, velarHookBridgeReady } from '../../hooks/VelarHookBridgeReady'
import { VelarHookCommandGateway } from '../../hooks/VelarHookCommandGateway'
import { VelarHookGuideRelay } from '../../hooks/VelarHookGuideRelay'
import { VelarHookHttpServer } from '../../hooks/VelarHookHttpServer'
import type { VelarHookRuntime } from '../../hooks/VelarHookRuntime'
import { typedIpc } from '../../ipc/TypedIpc'
import type { AppResourcePluginInstaller } from '../../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../../resources/AppResourcePluginService'
import type { ScheduledTaskService } from '../../scheduler/ScheduledTaskService'
import { VelarHookEndpointStore } from '../../storage/hooks/VelarHookEndpointStore'
import { writeWindowCaptureArtifact } from '../../storage/hooks/WindowCaptureArtifactStore'
import type { SystemRuntimeDesktopActions } from '../../system/Runtime'

import { getVelarHookTargetWindow } from './windowTargeting'

const HookWorkbenchBridgeReadyTimeoutMs = 15_000

/** plugin_op 适配器依赖:与 System_* IPC 同源实例,保证 headless 与 UI 状态不分叉。 */
interface VelarHookPluginOpDependencies {
  appResourcePluginService: AppResourcePluginService
  appResourcePluginInstaller: AppResourcePluginInstaller
  configService: ConfigService
  /** 动态引导气泡应答中继（guide_op）。 */
  guideRelay: VelarHookGuideRelay
  /** 控制面 op（navigate_page/config_op/guide_op）的内测门控判定。 */
  controlPlaneAccess: () => boolean
}

function createVelarHookCommandGateway(
  velarHookRuntime: VelarHookRuntime,
  chatService: ChatService,
  scheduledTaskService: ScheduledTaskService,
  pluginOpDependencies: VelarHookPluginOpDependencies,
  desktopActions: SystemRuntimeDesktopActions = {}
): VelarHookCommandGateway {
  const {
    appResourcePluginService,
    appResourcePluginInstaller,
    configService,
    guideRelay,
    controlPlaneAccess,
  } = pluginOpDependencies
  /** 控制面 op 内测门（official/administrator）；未达标直接判失败，不泄漏能力面。 */
  const assertControlPlaneAccess = (): void => {
    if (!controlPlaneAccess()) {
      throw new AppError(
        'VALIDATION',
        'FEATURE_GATED: control-plane ops require an official/administrator account.'
      )
    }
  }
  /** 主窗口页面 id → hash 路径（settings 走 buildMainSettingsWindowRoute 深链）。 */
  const navigatePagePathById: Record<string, string> = {
    chat: '/chat',
    workbench: '/workbench',
    tasks: '/tasks',
    archive: '/archive',
    profile: '/account/profile',
    'token-usage': '/account/token-usage',
    settings: '/settings',
  }
  /**
   * hook 目标窗口解析+聚焦（所有可见性操作的共同前置）。
   * 界面反馈硬要求：不论 send/focus/screenshot，都要把用户视线带到实际操作的会话上。
   * - workbench 会话：路由到该项目根的 standalone 窗口（无则打开，window-first）；
   * - chat 会话：主窗口。
   * 随后 restore/show/focus，可选等 renderer hook 桥就绪（发消息前必须等，避免丢事件）。
   */
  const resolveAndFocusHookWindow = async (
    sessionId: string,
    options: { waitBridgeReady?: boolean; assertCurrent?: () => void } = {}
  ): Promise<{
    window: BrowserWindow
    surface: 'chat' | 'workbench'
    projectRoot: Nullable<string>
  }> => {
    const { surface, projectRoot } = await chatService.resolveHookSessionSurface(sessionId)
    options.assertCurrent?.()
    const openWindowForRoot = desktopActions.openWorkbenchWindowForRoot

    options.assertCurrent?.()
    const window =
      surface === 'workbench' && projectRoot
        ? (desktopActions.findWorkbenchWindowByRootPath?.(projectRoot) ??
          (openWindowForRoot
            ? await openWindowForRoot({ projectRootPath: projectRoot })
            : getVelarHookTargetWindow(projectRoot)))
        : getVelarHookTargetWindow()
    options.assertCurrent?.()
    if (!window) {
      throw new AppError('VALIDATION', 'No Velar window is available for the hook session.')
    }

    if (options.waitBridgeReady) {
      const ready = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookWorkbenchBridgeReadyTimeoutMs
      )
      options.assertCurrent?.()
      if (!ready) {
        throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
      }
    }

    options.assertCurrent?.()
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    window.focus()
    // 界面反馈硬要求的另一半:窗口前置只是 OS 级,聊天界面还要真的切到目标会话。
    // chat 面通知 renderer 把目标会话选中(等价侧边栏点击;成员/folder id 由 renderer 解析,
    // 不存在的目标由 renderer 静默忽略——send 新建路径会自己激活)。缺这一步时 focus/send
    // 对已存在会话只聚焦窗口、界面永远停在原成员(真机踩坑)。workbench 面窗口本身即目标。
    if (surface === 'chat') {
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookFocusSession, { sessionId })
    }
    return { window, surface, projectRoot }
  }

  return new VelarHookCommandGateway(velarHookRuntime, {
    sendTask: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      // 窗口先行推广到 send（不只 start）：每次 hook 发消息都把对应窗口带到前台并聚焦，
      // 用户能看到每一步操作，而不只是首次。事件发给聚焦后的正确窗口（workbench 会话进项目窗）。
      const { window, surface, projectRoot } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })

      // 图片输入透传:只留合法项(有 base64 数据 + image/ 媒体类型),上限 4 张防滥用。
      const imageAttachments = (command.imageAttachments ?? [])
        .filter((item) => !!item?.data?.trim() && item.mediaType?.startsWith('image/'))
        .slice(0, 4)

      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
        sessionId,
        workspaceRoot:
          toOptional(normalizeHookText(command.workspaceRoot)) ?? toOptional(projectRoot),
        workbenchProjectRoot: surface === 'workbench' ? toOptional(projectRoot) : undefined,
        folderId: toOptional(normalizeHookText(command.folderId)),
        browserSiteUrl: toOptional(normalizeHookText(command.browserSiteUrl)),
        messageId: command.id?.trim() || `hook:${randomUUID()}`,
        message: command.message.trim(),
        timestamp: Date.now(),
        config: toOptional(command.config),
        imageAttachments: isEmpty(imageAttachments) ? undefined : imageAttachments,
      })
      return {
        accepted: true,
        sessionId,
        surface,
        windowFocused: true,
      }
    },
    startWorkbenchSession: async (command, authorization) => {
      const projectRoot = command.projectRoot.trim()
      const sessionId = command.sessionId?.trim()
      if (!sessionId) {
        throw new AppError(
          'VALIDATION',
          'No generated session is available for hook start_workbench_session.'
        )
      }

      // 硬要求：hook 的 workbench 任务不允许后台隐形。窗口先行——找到/打开该项目根的
      // standalone Workbench 窗口（新开时项目会注册进项目工作区），任务事件发给项目窗口，
      // 会话与流式直接落在用户可见的工作台里。
      const openWindowForRoot = desktopActions.openWorkbenchWindowForRoot
      authorization.assertCurrent()
      const window =
        desktopActions.findWorkbenchWindowByRootPath?.(projectRoot) ??
        (openWindowForRoot
          ? await openWindowForRoot({ projectRootPath: projectRoot })
          : getVelarHookTargetWindow(projectRoot))
      authorization.assertCurrent()
      if (!window) {
        throw new AppError(
          'VALIDATION',
          'No Velar window is available for hook start_workbench_session.'
        )
      }

      // 新开窗口的 renderer 需要完成水合并挂上 hook 桥订阅，事件才不会被丢弃。
      const bridgeReady = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookWorkbenchBridgeReadyTimeoutMs
      )
      authorization.assertCurrent()
      if (!bridgeReady) {
        throw new AppError(
          'TIMEOUT',
          'Workbench window renderer did not become hook-ready in time.'
        )
      }

      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()

      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
        sessionId,
        workspaceRoot: projectRoot,
        workbenchProjectRoot: projectRoot,
        messageId: command.id?.trim() || `hook:${randomUUID()}`,
        message: command.message.trim(),
        timestamp: Date.now(),
        config: toOptional(command.config),
      })
      return {
        accepted: true,
        sessionId,
        projectRoot,
        surface: 'workbench',
        windowOpened: true,
      }
    },
    abortSession: async (command) => {
      chatService.handleAbort(getVelarHookTargetWindow(), {
        sessionId: command.sessionId.trim(),
      })
      return {
        requested: true,
      }
    },
    provideGuidance: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const messageId = command.id?.trim() || `hook-guidance:${randomUUID()}`
      const timestamp = Date.now()
      // 先完成可能跨异步边界的窗口解析，再把引导送入内核；这样送入内核到 renderer
      // 可见广播之间没有 await，注销无法把一条半完成的旧 Hook 引导留在内部队列。
      const { window: guidanceWindow } = await resolveAndFocusHookWindow(sessionId, {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      await chatService.handleProvideGuidance(
        {
          sessionId,
          message: {
            messageId,
            timestamp,
            role: 'user',
            textBlocks: [command.message.trim()],
            toolCalls: [],
          },
        },
        authorization
      )
      authorization.assertCurrent()
      typedIpc.renderer.send(guidanceWindow.webContents, IpcChannel.Chat_HookProvideGuidance, {
        sessionId,
        messageId,
        message: command.message.trim(),
        timestamp,
      })
      return {
        delivered: true,
      }
    },
    provideInput: async (command, authorization) => {
      // 应答显式的 awaiting-input 等待点（等价前端输入框回答 agent 追问）。
      // 先聚焦让用户看到答案落入哪个会话，再把答案送进内核放行执行。
      await resolveAndFocusHookWindow(command.sessionId.trim(), {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      await chatService.handleProvideInput({
        sessionId: command.sessionId.trim(),
        answer: command.answer.trim(),
      })
      return { delivered: true }
    },
    focusSession: async (command, authorization) => {
      // 纯界面导航：把会话所在窗口带到前台并聚焦，不发消息、不改运行态。
      // 等 hook 桥就绪再发选中事件,否则冷启动窗口会静默丢事件(focus 报成功但界面没切)。
      const { surface, projectRoot } = await resolveAndFocusHookWindow(command.sessionId.trim(), {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      return { focused: true, surface, projectRoot: toOptional(projectRoot) }
    },
    captureWindow: async (command, authorization) => {
      // 截取会话所在窗口画面存 PNG，返回路径——外部驱动据此自证界面反馈。
      const { window } = await resolveAndFocusHookWindow(command.sessionId.trim(), {
        assertCurrent: () => authorization.assertCurrent(),
      })
      const image = await window.webContents.capturePage()
      authorization.assertCurrent()
      const outputDir = normalizeHookText(command.outputDir) ?? tmpdir()
      authorization.assertCurrent()
      const filePath = await writeWindowCaptureArtifact({
        outputDir,
        sessionId: command.sessionId,
        png: image.toPNG(),
      })
      authorization.assertCurrent()
      const size = image.getSize()
      return { captured: true, filePath, width: size.width, height: size.height }
    },
    showBrowserPreview: async (command, authorization) => {
      const showBrowserPreviewWindow = desktopActions.showCrewBrowserPreviewWindow
      if (!showBrowserPreviewWindow) {
        throw new AppError('VALIDATION', 'Browser picture-in-picture window is unavailable.')
      }

      const sessionId = command.sessionId.trim()
      const instanceId = command.instanceId.trim()
      const { window: ownerWindow } = await resolveAndFocusHookWindow(sessionId, {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      const windowState = await showBrowserPreviewWindow({
        target: {
          parentCrewSessionId: sessionId,
          instanceId,
          title: normalizeHookText(command.title) ?? `Browser ${instanceId}`,
          locale: command.locale === 'en-US' ? 'en-US' : 'zh-CN',
        },
        ownerWindow,
      })
      authorization.assertCurrent()
      return { opened: true, ...windowState }
    },
    getStatus: async (command) => ({
      snapshot: velarHookRuntime.listEvents({
        sessionId: command.sessionId.trim(),
        limit: 50,
      }),
    }),
    getTranscript: async (command) =>
      chatService.handleLoadSessionTranscript({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
      }),
    getDebug: async (command) =>
      chatService.handleLoadSessionDebug({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
        full: command.full,
      }),
    resolveConfirmation: async (command, authorization) => {
      // 复用前端「批准/拒绝」确认卡的同一条后端路径，让 hook 能 headless 放行工具确认流。
      // cardResults 等价前端点卡片动作按钮:proposal_review/scheduled-task 等「读卡结果
      // 决定语义」的工具,只有 approved 布尔会被判成退回(actionKind 缺失)。
      const allowedActionKinds = new Set([
        'acknowledge',
        'reject',
        'submit_input',
        'submit_form',
        'enable_prompt_features',
      ])
      const userActionCardResults = (command.cardResults ?? [])
        .filter((entry) => allowedActionKinds.has(entry.actionKind))
        .map((entry) => ({
          cardId: entry.cardId,
          actionKind: entry.actionKind as UserActionCardResult['actionKind'],
          approved: entry.approved,
          message: toOptional(normalizeHookText(entry.message)),
          values: entry.values,
        }))
      const sessionId = command.sessionId.trim()
      // 先让 renderer 重进 streaming 态,再放行 resume:UI 点按钮会自己 re-prime,hook 批准
      // 绕过 renderer,不补则批准后的恢复流被当迟到输入丢弃、不落 state store（见桥注释）。
      // 仅批准需要(拒绝会终止/非终止跳过,不产生后续恢复流)。fire-and-forget:re-prime 在
      // 恢复流的模型输出之前(有模型延迟)几乎必然先落地;waitBridgeReady 保事件不早于订阅。
      if (command.approved) {
        const { window } = await resolveAndFocusHookWindow(sessionId, {
          waitBridgeReady: true,
          assertCurrent: () => authorization.assertCurrent(),
        })
        authorization.assertCurrent()
        typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookResolveConfirmation, {
          sessionId,
        })
      }
      authorization.assertCurrent()
      await chatService.handleResolveConfirmation({
        sessionId,
        approved: command.approved,
        rejectionMessage: toOptional(normalizeHookText(command.rejectionMessage)),
        userActionCardResults: userActionCardResults.length ? userActionCardResults : undefined,
      })
      return {
        resolved: true,
        approved: command.approved,
        cardResultCount: userActionCardResults.length,
      }
    },
    getRuntimeStatus: async (command) => {
      // KernelRuntimeStatus 是定型接口(无 index 签名),包成 Record 满足 adapter 返回类型。
      const status = await chatService.handleRuntimeStatus({
        sessionId: command.sessionId.trim(),
      })
      return { ...status }
    },
    waitForIdle: async (command, authorization) => {
      const status = await chatService.handleWaitForRuntimeIdle(
        {
          sessionId: command.sessionId.trim(),
          timeoutMs: command.timeoutMs,
        },
        authorization
      )
      return { ...status }
    },
    listSessions: async (command) =>
      chatService.handleListHookSessions({
        surface: command.surface,
        projectRoot: command.projectRoot,
      }),
    createScheduledTask: async (command) => {
      // 直通 ScheduledTaskService(与提案卡点确认走的 renderer IPC 同一服务):
      // 自驱测试/无人值守需要任务夹具,提案卡是 notice 无法 headless 点击。
      const task = scheduledTaskService.createTask({
        name: command.name.trim(),
        prompt: command.prompt.trim(),
        schedule: command.schedule,
        space: resolveWorkspaceSpaceKind(
          command.space,
          WorkspaceSpaceKind.System,
          'hook.create_scheduled_task.space'
        ),
        workspaceRoot: toOptional(normalizeHookText(command.workspaceRoot)),
        browserUrl: toNullable(normalizeHookText(command.browserUrl)),
        provider: toNullable(command.config?.provider),
        model: toNullable(normalizeHookText(command.config?.model)),
        reasoningLevel: toNullable(command.config?.reasoningLevel),
        promptFeatures: command.config?.promptFeatures,
        goalMode: command.config?.goalMode,
        enabled: command.enabled ?? true,
      })
      return { created: true, taskId: task.id, name: task.name }
    },
    compactSession: async (command, authorization) => {
      // 压缩看门/contextViewStore 记账都在 renderer——把驱动事件发给目标窗口，
      // 测试驱动:由 renderer 走 compactSessionContext(sessionId) 内部压缩循环(手动压缩功能已移除)。
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookCompactSession, { sessionId })
      return { dispatched: true, sessionId }
    },
    armHandoff: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookArmHandoff, { sessionId })
      return { dispatched: true, sessionId }
    },
    resolveHandoff: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookResolveHandoff, {
        sessionId,
        approved: command.approved,
      })
      return { dispatched: true, sessionId, approved: command.approved }
    },
    pluginOp: async (command) => {
      // headless 插件市场运维:list 直读目录;install 后台起安装(状态轮询 list 观察,
      // 与 renderer IPC 同语义);set_enabled 完整镜像 System_SetAppResourcePluginEnabled
      // 的副作用链(config 落盘→runtime 停用集→广播全窗口),UI 与 headless 状态不分叉。
      if (command.op === 'list') return { catalog: appResourcePluginService.listCatalog() }
      const pluginId = command.pluginId?.trim()
      if (!isAppResourcePluginId(pluginId)) {
        throw new AppError('VALIDATION', `未知资源插件：${String(command.pluginId)}`)
      }
      if (command.op === 'install') {
        void appResourcePluginInstaller.install(pluginId)
        return { installStarted: true, pluginId, catalog: appResourcePluginService.listCatalog() }
      }
      const disabled = configService.setAppResourcePluginEnabled(pluginId, command.enabled === true)
      appResourceRuntime.setDisabledPlugins(disabled)
      void appResourcePluginInstaller.synchronizeRuntime(pluginId)
      const catalog = appResourcePluginService.listCatalog()
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed() || window.webContents.isDestroyed()) continue
        typedIpc.renderer.send(
          window.webContents,
          IpcChannel.System_AppResourcePluginsChanged,
          catalog
        )
      }
      return { pluginId, enabled: command.enabled === true, catalog }
    },
    navigatePage: async (command, authorization) => {
      // AI 操控基础动作：把主窗口导航到指定页面（settings 支持 tab/focus 深链）。
      assertControlPlaneAccess()
      const focusMainWindowAtPagePath = desktopActions.focusMainWindowAtPagePath
      if (!focusMainWindowAtPagePath) {
        throw new AppError('VALIDATION', 'Main window navigation is unavailable.')
      }

      const route =
        command.page === 'settings'
          ? buildMainSettingsWindowRoute({
              tab: toOptional(normalizeHookText(command.settingsTab)),
              focus: toOptional(normalizeHookText(command.settingsFocus)),
              request: Date.now(),
            })
          : navigatePagePathById[command.page]
      await focusMainWindowAtPagePath(route)
      authorization.assertCurrent()
      return { navigated: true, page: command.page, route }
    },
    configOp: async (command, authorization) => {
      // AI 操控基础动作：读/改配置。patch 是顶层浅合并 read-merge-write，
      // 写入走 ConfigService 既有 normalizer（含 provider-script 可用性收敛）兜底。
      assertControlPlaneAccess()
      if (command.key === 'chat') {
        if (command.op === 'patch') {
          configService.chatConfig = { ...configService.chatConfig, ...command.patch }
          authorization.assertCurrent()
        }
        return { key: 'chat', patched: command.op === 'patch', config: configService.chatConfig }
      }

      if (command.op === 'patch') {
        configService.systemConfig = { ...configService.systemConfig, ...command.patch }
        authorization.assertCurrent()
      }
      return { key: 'system', patched: command.op === 'patch', config: configService.systemConfig }
    },
    guideOp: async (command, authorization) => {
      // 动态引导气泡：show 推送到主窗口（窗口先行聚焦），wait_result 挂起等用户应答，hide 清场。
      assertControlPlaneAccess()
      if (command.op === 'wait_result') {
        const result = await guideRelay.waitForResult(
          toOptional(normalizeHookText(command.bubbleId)) ?? null,
          command.timeoutMs
        )
        authorization.assertCurrent()
        return { waited: true, resolved: !!result, result: result ?? null }
      }

      const window = getVelarHookTargetWindow()
      if (!window) {
        throw new AppError('VALIDATION', 'No Velar main window is available for guide commands.')
      }

      if (command.op === 'hide') {
        guideRelay.clear()
        typedIpc.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
          kind: 'hide',
        })
        return { dispatched: true }
      }

      const ready = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookWorkbenchBridgeReadyTimeoutMs
      )
      authorization.assertCurrent()
      if (!ready) {
        throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
      }

      const bubbleId = `guide-${randomUUID()}`
      guideRelay.register(bubbleId)
      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()
      typedIpc.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
        kind: 'show',
        bubbleId,
        bubble: command.bubble!,
      })
      return { dispatched: true, bubbleId }
    },
    petOp: async (command, authorization) => {
      // 桌面宠物召唤/收回/模拟语音：与设置页和实时语音窗口复用同一 WindowManager 链路。
      assertControlPlaneAccess()
      if (command.op === 'close') {
        desktopActions.closePetWindow?.()
        return { closed: true }
      }
      const openPetWindow = desktopActions.openPetWindow
      if (!openPetWindow) {
        throw new AppError('VALIDATION', 'Pet window is unavailable in this runtime.')
      }
      await openPetWindow({
        locale: toOptional(normalizeHookText(command.locale)),
        startRealtimeOnboarding: command.op === 'open' && command.onboarding === true,
      })
      authorization.assertCurrent()
      if (command.op === 'say') {
        const sendPetChatReply = desktopActions.sendPetChatReply
        if (!sendPetChatReply) {
          throw new AppError('VALIDATION', 'Pet realtime debug input is unavailable.')
        }
        const message = command.message!.trim()
        const repeat = command.repeat !== false
        sendPetChatReply({ kind: 'debug-realtime-input', text: message, repeat })
        return { delivered: true, repeated: repeat }
      }
      return { opened: true, realtimeOnboardingStarted: command.onboarding === true }
    },
    bridgePing: async (command, authorization) => {
      // 无副作用活性探测:向主窗口 renderer 桥发 ping(nonce),等 pong 往返。
      // 不建会话、不发消息、不聚焦窗口——取代 agent-lab 旧的「回一个字:好」send 探针
      // (那会在用户侧边栏留下探活会话垃圾)。ready 锁存抓不到 HMR 假死,往返才算数。
      const window = getVelarHookTargetWindow()
      if (!window) return { alive: false, reason: 'no_window' }

      const nonce = `bridge-ping-${randomUUID()}`
      const timeoutMs = Math.min(Math.max(command.timeoutMs ?? 5_000, 500), 30_000)
      const startedAt = Date.now()
      // 先登记 waiter 再发事件,避免 pong 抢在登记前到达。
      const pongPromise = velarHookBridgePing.waitForPong(nonce, timeoutMs)
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookBridgePing, { nonce })
      const alive = await pongPromise
      authorization.assertCurrent()
      return {
        alive,
        roundTripMs: alive ? Date.now() - startedAt : null,
        timeoutMs,
      }
    },
    resolveSessionId: async (rawSessionId) => chatService.resolveHookMemberSessionId(rawSessionId),
  })
}

function normalizeHookText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

function resolveVelarHookToken(): string {
  return normalizeHookText(process.env['VELAR_HOOKS_TOKEN']) ?? randomUUID()
}

function resolveVelarHookHttpPort(): number {
  const value = Number(process.env['VELAR_HOOKS_PORT'] ?? '48741')
  return Number.isInteger(value) && value >= 0 && value <= 65_535 ? value : 48741
}

export function resolveVelarHookEndpointFilePath(): string {
  return (
    normalizeHookText(process.env['VELAR_HOOKS_ENDPOINT_FILE']) ??
    join(tmpdir(), 'velaros-hooks-endpoint.json')
  )
}

/**
 * Velar Hooks 装配：事件总线晚于 chat/scheduler 就绪，此处接线引导中继、命令网关与本机
 * loopback HTTP 服务。命令网关把所有外部指令回旋到正式 chat/kernel 入口。
 */
export function assembleHooks(deps: {
  velarHookRuntime: VelarHookRuntime
  chatService: ChatService
  scheduledTaskService: ScheduledTaskService
  appResourcePluginService: AppResourcePluginService
  appResourcePluginInstaller: AppResourcePluginInstaller
  configService: ConfigService
  /** 控制面 op 内测门控（official/administrator）。 */
  getOfficialPluginAccess: () => boolean
  desktopActions: SystemRuntimeDesktopActions
}) {
  const {
    velarHookRuntime,
    chatService,
    scheduledTaskService,
    appResourcePluginService,
    appResourcePluginInstaller,
    configService,
    getOfficialPluginAccess,
    desktopActions,
  } = deps
  const velarHookGuideRelay = new VelarHookGuideRelay()
  const velarHookCommandGateway = createVelarHookCommandGateway(
    velarHookRuntime,
    chatService,
    scheduledTaskService,
    {
      appResourcePluginService,
      appResourcePluginInstaller,
      configService,
      guideRelay: velarHookGuideRelay,
      // 控制面新 op 家族（导航/配置/引导气泡）内测门控：official/administrator。
      controlPlaneAccess: getOfficialPluginAccess,
    },
    desktopActions
  )
  const velarHookHttpServer = new VelarHookHttpServer({
    runtime: velarHookRuntime,
    gateway: velarHookCommandGateway,
    host: '127.0.0.1',
    port: resolveVelarHookHttpPort(),
    token: resolveVelarHookToken(),
    resolveSessionId: (rawSessionId) => chatService.resolveHookMemberSessionId(rawSessionId),
    endpointStore: new VelarHookEndpointStore(resolveVelarHookEndpointFilePath()),
  })
  return { velarHookGuideRelay, velarHookCommandGateway, velarHookHttpServer }
}
