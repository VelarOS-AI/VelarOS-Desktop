import { app, powerMonitor } from 'electron'

import { Log } from '@velaros-ai/velaros/core'

import { type IpcRegistryApi } from '../../adapters/ipc/IpcRegistry'
import {
  type AccountRuntimeApi,
  createAccountRuntime,
} from '../../application/runtime/AccountRuntime'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import type { ServiceBundle } from '../assembly/RuntimeTypes'
import { shellEnvironment } from '../assembly/SharedResources'
import { createApplicationIpcRegistry } from '../ipc'

import type { ApplicationServices } from './ApplicationRuntime'
import { createMainServiceShutdown } from './Lifecycle'
import { MainServiceWarmup } from './Lifecycle'

/**
 * 主进程服务生命周期管理器。
 *
 * 职责：
 *  1. 接收组合根创建的服务实例，持有它们的运行期。
 *  2. 启动预热：登录环境、凭据目录与账号。
 *  3. 通过进程通信适配器层注册所有处理器。
 *  4. 释放资源。
 *
 * IPC 模块持有通道生命周期，Service 通过业务适配器提供处理逻辑。
 */
export class MainServices implements ApplicationServices {
  private readonly log = Log.tag('MainServices')
  /** IPC endpoint 实例需要复用，才能让 IpcEndpoint 的重复注册保护生效。 */
  private readonly ipcRegistry: IpcRegistryApi
  private releaseIpc?: () => void
  private releaseUpdateListeners?: () => void
  private releaseActivation?: () => void
  private readonly releaseAccountSession: () => void
  /** 调试 Hook 的账号生命周期独立于本机计划与基础会话。 */
  private readonly accountRuntime: AccountRuntimeApi
  private closing?: Promise<void>
  private readonly startup = new MainServiceWarmup()

  /** 组合根交付服务集合与窗口关闭回执，退出时保证 renderer 最后一次保存仍能落盘。 */
  constructor(
    private readonly services: ServiceBundle,
    private readonly closeWindows: () => Promise<void>
  ) {
    this.ipcRegistry = createApplicationIpcRegistry(this.services)
    // API 停用时已有授权仍在磁盘上，退出或换号必须同样撤销。
    this.releaseAccountSession = this.services.cloudAccountService.subscribeSessionEnded(() =>
      this.services.publicApiGrants.clearSession()
    )
    this.accountRuntime = createAccountRuntime({
      access: sessionAccess,
      ingress: this.services.velarHookHttpServer,
      interrupt: [
        () => this.services.hookBridge.reset(),
        () => this.services.hookTaskDelivery.interrupt(),
        () => this.services.velarHookGuideRelay.clear(),
        // 账号退出后，人员与执行入口由账号租约拒绝；此处回收 Hook、检视与命令行资源。
        () => this.services.runtimeInspection.interrupt(),
        () => this.services.cliService.interrupt(),
      ],
      refreshSession: () => this.services.cloudAccountService.getSnapshot(),
      onAccountReady: () => this.services.desktopUpdateService.reconnect(),
    })
  }

  /** 预先解析登录环境；命令环境不可用只记录诊断，保留应用入口以便安装和修复。 */
  private async primeShellEnvironment(): Promise<void> {
    try {
      await shellEnvironment.resolveShell()
    } catch (error) {
      this.log.warn('命令环境不可用，保留应用入口以便安装和修复', error)
    }
  }

  /** 启动时回收已退出进程的环境；安装损坏留给设置页显示，不阻断修复入口。 */
  private async collectSkillEnvironments(): Promise<void> {
    try {
      await this.services.features.collect()
    } catch (error) {
      this.log.warn('Skill 环境回收失败', error)
    }
  }

  /** 应用 ready 后的预热入口。 */
  public warmup(): Promise<void> {
    return this.startup.run([
      () => this.startUpdates(),
      () => this.primeShellEnvironment(),
      () => this.collectSkillEnvironments(),
      // 必须在创建主窗口前确认应用私有凭据目录可用，避免带着不可持久化的登录态运行。
      () => this.services.cloudAccountService.ensureCredentialStorageAccess(),
      () => this.services.productAnalyticsLifecycle.start(),
      () => this.startBuiltinServices(),
      // Hook localhost 入口常驻以返回清晰登录提示。
      () => this.accountRuntime.start(),
    ])
  }

  private async startBuiltinServices(): Promise<void> {
    const { features, scheduledTasks, publicApi } = this.services
    const activate = async (id: string, enabled: boolean): Promise<void> => {
      if (id === 'scheduled-tasks') {
        if (enabled) await scheduledTasks.start()
        else scheduledTasks.suspend()
      } else if (id === 'mcp-server') {
        if (enabled) await publicApi.start()
        else await publicApi.stop()
      }
    }
    this.releaseActivation = features.subscribeActivation(activate)
    try {
      await this.services.browserService.start()
    } catch (error) {
      this.log.caught('浏览器运行时启动失败', error)
    }
    // 外部应用可能只持有暂停授权，公布地址前先恢复本机计划，不依赖首次列表请求。
    for (const id of ['scheduled-tasks', 'mcp-server']) {
      if (this.startup.isStopping || !features.isEnabled(id)) continue
      try {
        await activate(id, true)
      } catch (error) {
        this.log.caught(`内置服务 ${id} 启动失败`, error)
      }
    }
  }

  private startUpdates(): void {
    const updates = this.services.desktopUpdateService
    const focus = (): void => updates.wake()
    const resume = (): void => updates.reconnect()
    app.on('browser-window-focus', focus)
    powerMonitor.on('resume', resume)
    this.releaseUpdateListeners = () => {
      app.removeListener('browser-window-focus', focus)
      powerMonitor.removeListener('resume', resume)
    }
    updates.start()
  }

  /** 注册所有 ipcMain.handle；每个 Adapter 只负责协议入口，业务仍在 Service。 */
  public registerHandlers(): void {
    if (this.startup.isStopping || this.releaseIpc) return
    this.releaseIpc = this.ipcRegistry.register()
    // beforeunload 的同步落盘仍使用 IPC；窗口关闭完成后再释放通道。
    app.once('will-quit', this.releaseIpc)
    void this.services.features.prepareBundled().catch((error) => {
      this.log.caught('内置功能安装介质预热失败', error)
    })
  }

  /** 先关闭执行入口，再按依赖顺序收束与落盘；全部步骤共享一个退出回执。 */
  public disposeAsync(): Promise<void> {
    if (this.closing) return this.closing
    // 回执先于同步取消通知登记；取消的订阅者重入退出时也拿到同一回执。
    const completion = Promise.withResolvers<void>()
    this.closing = completion.promise
    void this.disposeServices().then(completion.resolve, completion.reject)
    return completion.promise
  }

  private async disposeServices(): Promise<void> {
    const stoppedWarmup = this.startup.stop()
    this.releaseActivation?.()
    this.services.featureAccess.close()
    const closedPublicApi = Promise.allSettled([this.services.publicApi.stop()])
    this.releaseUpdateListeners?.()
    // 应用退出立即永久封闭聊天准入；先观察回执，按依赖顺序收取关闭结果。
    this.services.hookBridge.close()
    this.services.velarHookGuideRelay.dispose()
    const closedHookDelivery = Promise.allSettled([this.services.hookTaskDelivery.close()])
    const closedInspection = Promise.allSettled([this.services.runtimeInspection.close()])
    const closedAssistance = Promise.allSettled([this.services.assistanceService.close()])
    const closedConversation = Promise.allSettled([this.services.conversationRuntime.close()])
    const closedCli = Promise.allSettled([this.services.cliService.dispose()])
    const closedAttachments = Promise.allSettled([this.services.attachmentService.close()])
    const closedEnvironment = Promise.allSettled([shellEnvironment.dispose()])
    const closedAnalyticsTimer = Promise.allSettled([
      this.services.productAnalyticsLifecycle.dispose(),
    ])
    const closedScheduled = Promise.allSettled([this.services.scheduledTasks.close()])
    const closedBrowser = Promise.allSettled([this.services.browserService.close()])
    this.accountRuntime.dispose()
    const shutdown = createMainServiceShutdown([
      { name: '初始化收尾', dispose: () => stoppedWarmup },
      { name: 'MCP 服务', dispose: () => unwrapCloseReceipt(closedPublicApi) },
      {
        name: '命令环境',
        dispose: () => unwrapCloseReceipt(closedEnvironment),
      },
      {
        name: '会话检视',
        dispose: () => unwrapCloseReceipt(closedInspection),
      },
      {
        name: 'Hook 投递',
        dispose: () => unwrapCloseReceipt(closedHookDelivery),
      },
      { name: '定时任务', dispose: () => unwrapCloseReceipt(closedScheduled) },
      { name: '账户任务准入', dispose: () => this.accountRuntime.disposeAsync() },
      {
        name: '原生短命令',
        dispose: () => unwrapCloseReceipt(closedCli),
      },
      {
        name: '聊天会话',
        dispose: () => unwrapCloseReceipt(closedConversation),
      },
      // 聊天会话关停后不再有新命令，这时停掉全部后台进程。
      { name: 'Feature 安装', dispose: () => this.services.features.dispose() },
      { name: '后台命令', dispose: () => this.services.shellHosts.dispose() },
      { name: '浏览器运行时', dispose: () => unwrapCloseReceipt(closedBrowser) },
      {
        name: '辅助模型任务',
        dispose: () => unwrapCloseReceipt(closedAssistance),
      },
      // 主窗口已完成最后保存；停止生产者后关闭其余窗口，存储、恢复确认与日志仍保持可用。
      { name: '应用窗口', dispose: this.closeWindows },
      { name: '聊天写入', dispose: () => this.services.historyService.close() },
      { name: '聊天恢复日志', dispose: () => this.services.streamRecoveryStore.close() },
      {
        name: '附件文件',
        dispose: () => unwrapCloseReceipt(closedAttachments),
      },
      { name: '工作区上下文', dispose: () => this.services.workspaceRootService.close() },
      { name: '更新服务', dispose: () => this.services.desktopUpdateService.dispose() },
      {
        name: '产品分析定时器',
        dispose: () => unwrapCloseReceipt(closedAnalyticsTimer),
      },
      {
        name: '产品分析',
        dispose: () => this.services.cloudAccountService.flushProductAnalytics(true),
      },
    ])
    try {
      await shutdown()
    } finally {
      this.releaseAccountSession()
    }
  }
}

/** 关闭启动时就观察拒绝；轮到相应阶段时再把该项失败交给现有收尾流程。 */
async function unwrapCloseReceipt(
  receipt: Promise<[PromiseSettledResult<unknown>]>
): Promise<void> {
  const [result] = await receipt
  if (result.status === 'rejected') throw result.reason
}
