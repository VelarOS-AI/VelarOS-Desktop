import { randomUUID } from 'node:crypto'

import type { BrowserWindow } from 'electron'

import { toOptional } from '@velaros/core'
import { isAppResourcePluginId } from '@velaros/core/constants/appResourcePlugins'
import { AppError } from '@velaros/core/error'
import { buildMainSettingsWindowRoute, IpcChannel } from '@velaros/ipc'

import type { ConfigService } from '../config/Service'
import { typedIpc } from '../ipc/TypedIpc'
import type { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'
import type { SystemRuntimeDesktopActions } from '../system/Runtime'

import { HookWorkbenchBridgeReadyTimeoutMs, normalizeHookText } from './DesktopHookWindowRouting'
import { velarHookBridgeReady } from './VelarHookBridgeReady'
import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'
import type { VelarHookGuideRelay } from './VelarHookGuideRelay'

interface DesktopHookControlPlaneHandlerDependencies {
  /** 与 System_* IPC 同源实例,保证 headless 与 UI 状态不分叉。 */
  appResourcePluginService: AppResourcePluginService
  appResourcePluginInstaller: AppResourcePluginInstaller
  configService: ConfigService
  /** 动态引导气泡应答中继（guide_op）。 */
  guideRelay: VelarHookGuideRelay
  /** 控制面 op（navigate_page/config_op/guide_op/pet_op）的内测门控判定。 */
  controlPlaneAccess: () => boolean
  desktopActions: SystemRuntimeDesktopActions
  resolveHookTargetWindow: (projectRoot?: string) => Nullable<BrowserWindow>
}

type DesktopHookControlPlaneAdapters = Pick<
  VelarHookCommandAdapters,
  'pluginOp' | 'navigatePage' | 'configOp' | 'guideOp' | 'petOp'
>

/**
 * hook 控制面命令实现：插件运维 / 页面导航 / 配置读改 / 引导气泡 / 桌面宠物。
 * 除 plugin_op 外全部经内测门（official/administrator），未达标直接判失败，不泄漏能力面。
 */
function createDesktopHookControlPlaneAdapters(
  deps: DesktopHookControlPlaneHandlerDependencies
): DesktopHookControlPlaneAdapters {
  const {
    appResourcePluginService,
    appResourcePluginInstaller,
    configService,
    guideRelay,
    controlPlaneAccess,
    desktopActions,
    resolveHookTargetWindow,
  } = deps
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

  return {
    pluginOp: async (command) => {
      // headless 插件市场运维:list 直读目录;install 后台起安装(状态轮询 list 观察,
      // 与 renderer IPC 同语义);set_enabled 走 AppResourcePluginService.setEnabled 单源
      // 副作用链(config 落盘→runtime 停用集→重同步→广播全窗口),与 System_* IPC 同一方法。
      if (command.op === 'list') return { catalog: appResourcePluginService.listCatalog() }
      const pluginId = command.pluginId?.trim()
      if (!isAppResourcePluginId(pluginId)) {
        throw new AppError('VALIDATION', `未知资源插件：${String(command.pluginId)}`)
      }
      if (command.op === 'install') {
        void appResourcePluginInstaller.install(pluginId)
        return { installStarted: true, pluginId, catalog: appResourcePluginService.listCatalog() }
      }
      const catalog = appResourcePluginService.setEnabled(pluginId, command.enabled === true)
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

      const window = resolveHookTargetWindow()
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
  }
}

export { createDesktopHookControlPlaneAdapters }
export type { DesktopHookControlPlaneAdapters, DesktopHookControlPlaneHandlerDependencies }
