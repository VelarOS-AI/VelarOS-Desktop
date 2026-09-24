import { Log } from '@velaros-ai/core'
import { app } from 'electron'

import {
  createAccountRuntime,
  type AccountRuntimeApi,
} from '../../application/runtime/AccountRuntime'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import type { IpcRegistryApi } from '../../adapters/ipc'
import { shellEnvironment } from '../assembly/SharedResources'

import type { ServiceBundle } from '../assembly/RuntimeTypes'
import type { ApplicationServices } from './ApplicationRuntime'
import { createApplicationIpcRegistry } from '../ipc'
import { createMainServiceShutdown } from './Lifecycle'
import { MainServiceWarmup } from './Lifecycle'

/**
 * 主进程服务生命周期管理器。
 *
 * 职责：
 *  1. 接收组合根创建的服务实例，持有它们的运行期。
 *  2. 启动预热：登录环境、凭据目录、账号与外部引擎。
 *  3. 通过进程通信适配器层注册所有处理器。
 *  4. 释放资源。
 *
 * IPC 模块持有通道生命周期，Service 通过业务适配器提供处理逻辑。
 */
export interface MainServicesApi extends ApplicationServices {}

export class MainServices implements MainServicesApi {
  private readonly log = Log.tag('MainServices')
  /** IPC endpoint 实例需要复用，才能让 IpcEndpoint 的重复注册保护生效。 */
  private readonly ipcRegistry: IpcRegistryApi
  private releaseIpc?: () => void
  /** Hook 入口常驻但锁定；只有 Cloud 实时验证通过后才启用调度、Hook 操作与 agent 执行。 */
  private readonly accountRuntime: AccountRuntimeApi
  private closing?: Promise<void>
  private readonly startup = new MainServiceWarmup()

  /** 组合根交付完整服务集合；生命周期管理不负责再次构造业务对象。 */
  constructor(private readonly services: ServiceBundle) {
    this.ipcRegistry = createApplicationIpcRegistry(this.services)
    this.accountRuntime = createAccountRuntime({
      access: sessionAccess,
      ingress: this.services.velarHookHttpServer,
      interrupt: [
        () => this.services.hookBridge.reset(),
        () => this.services.hookTaskDelivery.interrupt(),
        () => this.services.velarHookGuideRelay.clear(),
        () => this.services.conversationRuntime.cancelAll(),
        () => this.services.assistanceService.interrupt(),
        () => this.services.runtimeInspection.interrupt(),
        () => this.services.engineChatService.interrupt(),
        () => this.services.whisperTranscriptionService.interrupt(),
        () => this.services.cliService.interrupt(),
        // 退出登录时 Agent 与命令台起的后台进程一并强杀。
        () => this.services.shellHosts.terminateAll(),
      ],
      refreshSession: () => this.services.cloudAccountService.getSnapshot(),
      onAccountReady: () => this.services.desktopUpdateService.start(),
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

  /** 应用 ready 后的预热入口。 */
  public warmup(): Promise<void> {
    return this.startup.run([
      () => this.primeShellEnvironment(),
      // 必须在创建主窗口前确认应用私有凭据目录可用，避免带着不可持久化的登录态运行。
      () => this.services.cloudAccountService.ensureCredentialStorageAccess(),
      () => this.services.productAnalyticsConsent.start(),
      // Hook localhost 入口常驻以返回清晰登录提示；调度和操作能力仍只在认证后恢复。
      () => this.accountRuntime.start(),
      // 外部引擎按资源插件的可用性收敛遗留 WAL 与审批；可用时保留可恢复会话。
      () => this.services.engineChatService.reconcileAvailability(),
    ])
  }

  /** 注册所有 ipcMain.handle；每个 Adapter 只负责协议入口，业务仍在 Service。 */
  public registerHandlers(): void {
    if (this.startup.isStopping || this.releaseIpc) return
    this.releaseIpc = this.ipcRegistry.register()
    // beforeunload 的同步落盘仍使用 IPC；窗口关闭完成后再释放通道。
    app.once('will-quit', this.releaseIpc)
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
    // 应用退出立即永久封闭聊天准入；先观察回执，按依赖顺序收取关闭结果。
    this.services.hookBridge.close()
    this.services.velarHookGuideRelay.dispose()
    const closedHookDelivery = Promise.allSettled([this.services.hookTaskDelivery.close()])
    const closedInspection = Promise.allSettled([this.services.runtimeInspection.close()])
    const closedEngine = Promise.allSettled([this.services.engineChatService.close()])
    const closedAssistance = Promise.allSettled([this.services.assistanceService.close()])
    const closedConversation = Promise.allSettled([this.services.conversationRuntime.close()])
    const closedCli = Promise.allSettled([this.services.cliService.dispose()])
    const closedAttachments = Promise.allSettled([this.services.attachmentService.close()])
    const closedSpeech = Promise.allSettled([this.services.whisperTranscriptionService.dispose()])
    const closedEnvironment = Promise.allSettled([shellEnvironment.dispose()])
    // 当前预热可能仍在磁盘操作中；先停止已开放的调度与执行入口，清理继续等其真实收尾。
    const closedResources = Promise.allSettled([this.services.appResourcePluginInstaller.dispose()])
    const closedConsent = Promise.allSettled([this.services.productAnalyticsConsent.dispose()])
    this.accountRuntime.dispose()
    const shutdown = createMainServiceShutdown([
      { name: '初始化收尾', dispose: () => stoppedWarmup },
      {
        name: '命令环境',
        dispose: async () => {
          const [result] = await closedEnvironment
          if (result.status === 'rejected') throw result.reason
        },
      },
      {
        name: '会话检视',
        dispose: async () => {
          const [result] = await closedInspection
          if (result.status === 'rejected') throw result.reason
        },
      },
      {
        name: 'Hook 投递',
        dispose: async () => {
          const [result] = await closedHookDelivery
          if (result.status === 'rejected') throw result.reason
        },
      },
      { name: '账户任务准入', dispose: () => this.accountRuntime.disposeAsync() },
      {
        name: '本地语音',
        dispose: async () => {
          const [result] = await closedSpeech
          if (result.status === 'rejected') throw result.reason
        },
      },
      {
        name: '原生短命令',
        dispose: async () => {
          const [result] = await closedCli
          if (result.status === 'rejected') throw result.reason
        },
      },
      {
        name: '原生执行引擎',
        dispose: async () => {
          const [result] = await closedEngine
          if (result.status === 'rejected') throw result.reason
        },
      },
      {
        name: '聊天会话',
        dispose: async () => {
          const [result] = await closedConversation
          if (result.status === 'rejected') throw result.reason
        },
      },
      // 聊天会话关停后不再有新命令，这时停掉全部后台进程。
      { name: '后台命令', dispose: () => this.services.shellHosts.dispose() },
      {
        name: '辅助模型任务',
        dispose: async () => {
          const [result] = await closedAssistance
          if (result.status === 'rejected') throw result.reason
        },
      },
      { name: '聊天写入', dispose: () => this.services.historyService.close() },
      { name: '聊天恢复日志', dispose: () => this.services.streamRecoveryStore.close() },
      {
        name: '附件文件',
        dispose: async () => {
          const [result] = await closedAttachments
          if (result.status === 'rejected') throw result.reason
        },
      },
      { name: '命令输出', dispose: () => this.services.commandOutputStore.close() },
      { name: '工作区上下文', dispose: () => this.services.workspaceRootService.close() },
      {
        name: '资源安装',
        dispose: async () => {
          const [result] = await closedResources
          if (result.status === 'rejected') throw result.reason
        },
      },
      { name: '更新服务', dispose: () => this.services.desktopUpdateService.dispose() },
      {
        name: '产品改进选择',
        dispose: async () => {
          const [result] = await closedConsent
          if (result.status === 'rejected') throw result.reason
        },
      },
      {
        name: '产品分析',
        dispose: () => this.services.cloudAccountService.flushProductAnalytics(),
      },
    ])
    await shutdown()
  }
}
