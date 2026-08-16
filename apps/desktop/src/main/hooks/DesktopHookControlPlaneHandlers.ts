import { randomUUID } from 'node:crypto'

import {
  ContextGovernancePresetNames,
  ContextGovernancePresets,
  type ContextGovernanceSessionRegistry,
  resolveContextGovernanceArmName,
} from '@velaros-ai/agent'
import { isPlainObject, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { app, type BrowserWindow } from 'electron'

import {
  buildMainSettingsWindowRoute,
  IpcChannel,
  isDebugOnlySettingsTabRoute,
  isSettingsTabRouteId,
  resolveSettingsTabRoute,
  type SystemContextGovernanceConfig,
} from '@velaros/ipc'

import { isAppResourcePluginId } from '@shared/constants/appResourcePlugins'
import { PetModId } from '@shared/pet/PetMod'

import type { ConfigService } from '../config/Service'
import { typedIpc } from '../ipc/TypedIpc'
import type { DesktopModService } from '../kernel/ModService'
import type { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'
import type { SystemRuntimeDesktopActions } from '../system/Runtime'

import {
  HookRendererBridgeReadyTimeoutMs,
  normalizeHookText,
  settleHookWindowFrame,
} from './DesktopHookWindowRouting'
import { velarHookBridgeReady } from './VelarHookBridgeReady'
import type { VelarHookCommandAdapters } from './VelarHookCommandGateway'
import type { VelarHookGuideRelay } from './VelarHookGuideRelay'

/**
 * 配置补丁的合并语义：**嵌套对象递归合并；数组与标量整块替换**。
 *
 * 顶层浅合并是个陷阱。`advancedRuntime` / `browser` / `memory` 这类嵌套块只要补一个子键，
 * 整块就被替换掉，缺席的兄弟键随后被 Normalizer 按**默认值**回填——调用方以为只改了一位，
 * 实际把同块其它键全打回出厂。代价是这条路径根本写不出一条"可以直接复制执行"的补救命令
 * （空间运行期门的 `remedy.command` 就曾被迫写成 get→手改→回写的两行加省略号占位符）。
 *
 * 数组反过来必须整块替换：`mcpServers` / `disabledToolNames` / `providerRuntimeConfigs`
 * 按下标合并会造出调用方从未描述过的混合行，比丢字段更难发现。
 */
function mergeConfigPatch<T extends object>(current: T, patch: Record<string, unknown>): T {
  const merged: Record<string, unknown> = { ...(current as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch)) {
    const existing = merged[key]
    merged[key] =
      isPlainObject(existing) && isPlainObject(value) ? mergeConfigPatch(existing, value) : value
  }
  return merged as T
}

interface DesktopHookControlPlaneHandlerDependencies {
  /** 与 System_* IPC 同源实例,保证 headless 与 UI 状态不分叉。 */
  appResourcePluginService: AppResourcePluginService
  appResourcePluginInstaller: AppResourcePluginInstaller
  configService: ConfigService
  modService: DesktopModService
  /**
   * 治理会话登记处：`governance_op` 的落点，也是 `config_op` 写 `contextGovernance` 后的推送目标。
   *
   * 装配期注册表按值拿过一次配置就再也不问 ConfigService 了，所以"写盘"与"生效"必须在同一个
   * handler 里成对发生——只写盘的那条路会让实验臂静默失效，四条臂跑成同一条。
   */
  contextGovernanceSessions: ContextGovernanceSessionRegistry
  /** 动态引导气泡应答中继（guide_op）。 */
  guideRelay: VelarHookGuideRelay
  /** 控制面 op（navigate_page/config_op/guide_op/pet_op）的内测门控判定。 */
  controlPlaneAccess: () => boolean
  desktopActions: SystemRuntimeDesktopActions
  resolveHookTargetWindow: () => Nullable<BrowserWindow>
}

type DesktopHookControlPlaneAdapters = Pick<
  VelarHookCommandAdapters,
  'pluginOp' | 'modOp' | 'navigatePage' | 'configOp' | 'governanceOp' | 'guideOp' | 'petOp'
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
    modService,
    contextGovernanceSessions,
    guideRelay,
    controlPlaneAccess,
    desktopActions,
    resolveHookTargetWindow,
  } = deps
  /** 配置失效通知：主进程绕开 renderer 改了配置后广播，渲染层收到即重读（避免陈旧快照覆盖）。 */
  const broadcastConfigChangedExternally = (key: 'chat' | 'system'): void => {
    typedIpc.renderer.broadcast(IpcChannel.Config_ChangedExternally, { key })
  }
  /**
   * 治理配置的唯一写入口：落盘 + 推给运行中的注册表 + 通知 renderer 重读，三步不可拆。
   *
   * 拆开就有三种失败态：只写盘 = 本次进程内永不生效（静默跑错臂）；只推注册表 = 重启后静默
   * 回默认（一次崩溃就把矩阵的后半段污染成另一条臂）；不通知 renderer = 它挂载时读的那份
   * 陈旧快照会在下一次任意设置写入时把整块回写回去，磁盘换回旧臂而进程内仍跑新臂，重启后静默
   * 换臂——正是矩阵数据被污染成"前半段 A3、后半段 A0"的形态，命令层零报错（审计 U14）。
   * 返回**注册表反馈的生效配置**而不是入参，因为宽容解析会钳制越界值——调用方要断言的是
   * "治理器现在按什么跑"，不是"我发过什么"。
   */
  const applyContextGovernance = (
    input: SystemContextGovernanceConfig,
    invalidateSessionId?: Nullable<string>
  ): Record<string, unknown> => {
    configService.systemConfig = { ...configService.systemConfig, contextGovernance: input }
    const effective = contextGovernanceSessions.configure(input)
    broadcastConfigChangedExternally('system')
    // 注册表按设计只对新会话应用新配置；点名的会话丢掉全部治理状态即可就地生效。
    const invalidated = normalizeHookText(invalidateSessionId)
    if (invalidated) contextGovernanceSessions.invalidateSession(invalidated)
    return {
      effective,
      arm: resolveContextGovernanceArmName(effective),
      invalidatedSessionId: invalidated ?? null,
    }
  }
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
    tasks: '/tasks',
    archive: '/archive',
    profile: '/account/profile',
    'token-usage': '/account/token-usage',
    mods: '/mods',
    settings: '/settings',
  }

  return {
    modOp: async (command) => {
      if (command.op === 'list') return { overview: await modService.getOverview() }
      const modId = command.modId?.trim()
      if (!modId) throw new AppError('VALIDATION', 'modId is required for set_enabled.')
      const activation = await modService.setEnabled(modId, command.enabled === true)
      return {
        modId,
        enabled: command.enabled === true,
        ...activation,
        overview: await modService.getOverview(),
      }
    },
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

      const settingsTab = normalizeHookText(command.settingsTab)
      // 不可达的 tab **不许回 navigated:true**。
      //
      // 渲染层对不可见 tab 的策略是静默不切（`useSettingsPageModel` 早返），所以"命令成功"与
      // "界面根本没动"在返回体上长得一模一样——上一轮给 game 门写的界面补救就是这么指向一条
      // 死路的。这里只拦**主进程能确定**的那一格：调试档 tab 的可见性钥匙
      // （`RendererPreferences.debugFeaturesEnabled`）在正式包里被 `AppConfigProvider` 同步强制
      // 成 false，且它的开关只在 `import.meta.env.DEV` 分支渲染——所以打包版里这两个 tab
      // **必然**不可达，判据是构建形态而不是任何运行态。
      //
      // 开发构建下的真值住在 renderer 的 localStorage，主进程看不见，于是刻意放行（宁可漏拦
      // 也不猜）。"零贡献即不渲染"同理不在覆盖面内——覆盖边界写进 headless-driving.md，
      // 不假装这道门是全的。
      if (
        app.isPackaged &&
        isSettingsTabRouteId(settingsTab) &&
        isDebugOnlySettingsTabRoute(settingsTab)
      ) {
        throw new AppError(
          'VALIDATION',
          `settings tab "${settingsTab}" is developer-only and has no entry point in a packaged build ` +
            '(its visibility switch only renders in dev builds). Navigating there would silently ' +
            'land on the default tab while the command still reported success.'
        )
      }

      // 已并入「扩展」聚合页的旧 tab（插件 / CLI / 技能）在这里就折到落点：路由与回报同一个值，
      // 否则命令回的是 `plugins`、界面停在 `extensions`，自证截图与返回体对不上。
      const resolvedSettingsTab = isSettingsTabRouteId(settingsTab)
        ? resolveSettingsTabRoute(settingsTab)
        : settingsTab
      // `--tab mods` 走得比重定向更准：注册表已是独立页面，直接落 `/mods`。
      //
      // 通用重定向把它折到「扩展」（那里也列已装 mod，深链/书签不会掉进空白页），但 headless
      // 与 AI 引导要的是**目标页面本身**——折到聚合页等于让自证截图拍到一个近似的地方。
      // 回报体里的 page 一并改写，否则命令说 `settings`、界面停在 `/mods`，又是一处对不上。
      const navigatedPage = command.page === 'settings' && settingsTab === 'mods'
        ? 'mods'
        : command.page
      const route =
        navigatedPage === 'settings'
          ? buildMainSettingsWindowRoute({
              tab: toOptional(resolvedSettingsTab),
              focus: toOptional(normalizeHookText(command.settingsFocus)),
              request: Date.now(),
            })
          : navigatePagePathById[navigatedPage]
      await focusMainWindowAtPagePath(route)
      authorization.assertCurrent()
      // 落定屏障：`focusMainWindowAtPagePath` 只 await 到 `window.location.hash = …` 这条
      // executeJavaScript 返回——hash 赋值即返回，hashchange → React 提交 → 绘制全在后面。
      // 而 navigate 的既定用法就是"导航完紧跟一张不带 --session 的 screenshot 自证"，
      // 不挡这一下就会拍到切换前那一帧，然后被读成"命令说成功、界面没动"。
      // 窗口拿不到时跳过（导航本身已经发出去了，不该因为拿不到窗口把命令判失败）。
      const navigatedWindow = resolveHookTargetWindow()
      if (navigatedWindow) await settleHookWindowFrame(navigatedWindow)
      authorization.assertCurrent()
      return {
        navigated: true,
        page: navigatedPage,
        route,
        settingsTab: navigatedPage === 'settings' ? toNullable(resolvedSettingsTab) : null,
      }
    },
    configOp: async (command, authorization) => {
      // AI 操控基础动作：读/改配置。patch 是 read-merge-write（嵌套块深合并，见
      // {@link mergeConfigPatch}），写入走 ConfigService 既有 normalizer（含 provider-script
      // 可用性收敛）兜底。
      assertControlPlaneAccess()
      if (command.key === 'chat') {
        if (command.op === 'patch') {
          configService.chatConfig = mergeConfigPatch(configService.chatConfig, command.patch ?? {})
          authorization.assertCurrent()
          broadcastConfigChangedExternally('chat')
        }
        return { key: 'chat', patched: command.op === 'patch', config: configService.chatConfig }
      }

      if (command.op === 'patch') {
        const patch = command.patch ?? {}
        configService.systemConfig = mergeConfigPatch(configService.systemConfig, patch)
        authorization.assertCurrent()
        // 治理配置补丁必须额外推给运行中的注册表：它装配期按值拿过一次就不再问 ConfigService，
        // 只写盘的补丁要等下次启动才生效——对跑分而言那就是一份静默错臂的数据。
        //
        // 推的是**合并后的整块**而不是补丁里那份：深合并之后 `patch.contextGovernance` 只是
        // 片段，把片段当整块推等于把调用方没提到的治理键全部静默清空。
        if (isPlainObject(patch.contextGovernance)) {
          contextGovernanceSessions.configure(configService.systemConfig.contextGovernance)
        }
        // 同理还有一处「写了盘却不生效」：renderer 只在挂载时读一次配置，之后每次设置写入
        // 都用**手上那份**整块回写。不通知它重读，下一次任意设置写入（甚至只是装个插件触发的
        // provider 同步）就会把这次补丁覆盖回去，命令层没有任何报错。
        broadcastConfigChangedExternally('system')
      }
      return { key: 'system', patched: command.op === 'patch', config: configService.systemConfig }
    },
    governanceOp: async (command, authorization) => {
      // 上下文治理实验臂控制（B3）：status 只读，set_arm/reset 落盘并推给运行中的治理器。
      assertControlPlaneAccess()
      const presets = [...ContextGovernancePresetNames]
      if (command.op === 'status') {
        const effective = contextGovernanceSessions.governanceConfig()
        const sessionId = normalizeHookText(command.sessionId)
        return {
          op: 'status',
          presets,
          effective,
          arm: resolveContextGovernanceArmName(effective),
          // 会话切片只在点名时给：治理状态是 per-session 的，没有 sessionId 就没有"哪个会话"可答。
          session: sessionId
            ? {
                sessionId,
                epochs: contextGovernanceSessions.epochReports(sessionId),
                handoff: contextGovernanceSessions.handoffSignal(sessionId),
              }
            : null,
        }
      }

      if (command.op === 'reset') {
        const applied = applyContextGovernance({}, command.invalidateSessionId)
        authorization.assertCurrent()
        return { op: 'reset', presets, ...applied }
      }

      const requested = command.arm!.trim()
      const preset = presets.find((name) => name === requested)
      if (!preset) {
        throw new AppError(
          'VALIDATION',
          `Unknown context-governance arm "${requested}". Known arms: ${presets.join(', ')}.`
        )
      }

      // 覆盖与预设做顶层浅合并，且**预设的 instruments 最后写**：overrides 是 B4 的阈值扫参面，
      // 让它改掉器械档就等于改掉臂身份，同一个 set_arm 请求会产出一条名不副实的数据。
      const applied = applyContextGovernance(
        {
          ...(command.overrides as SystemContextGovernanceConfig | undefined),
          ...ContextGovernancePresets[preset],
        },
        command.invalidateSessionId
      )
      authorization.assertCurrent()
      return { op: 'set_arm', presets, requestedArm: preset, ...applied }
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
        HookRendererBridgeReadyTimeoutMs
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
      if (!modService.isModActive(PetModId)) {
        throw new AppError('UNAVAILABLE', '桌面宠物 Mod 未启用。请先在 Mods 页面启用。')
      }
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
