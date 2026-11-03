import { app } from 'electron'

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

  /** 组合根交付服务集合与窗口关闭回执，退出时保证 renderer 最后一次保存仍能落盘。 */
  constructor(
    private readonly services: ServiceBundle,
    private readonly closeWindows: () => Promise<void>
  ) {
    this.ipcRegistry = createApplicationIpcRegistry(this.services)
    this.accountRuntime = createAccountRuntime({
      access: sessionAccess,
      ingress: this.services.velarHookHttpServer,
      interrupt: [
        () => this.services.hookBridge.reset(),
        () => this.services.hookTaskDelivery.interrupt(),
        () => this.services.velarHookGuideRelay.clear(),
        () => this.services.conversationRuntime.cancelAll(),
        () => this.services.browserPreviewService.interrupt(),
        () => this.services.assistanceService.interrupt(),
        () => this.services.memoryService.capture.interrupt(),
        () => this.services.runtimeInspection.interrupt(),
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

  /** 启动时回收已退出进程的环境；安装损坏留给设置页显示，不阻断修复入口。 */
  private async collectSkillEnvironments(): Promise<void> {
    try {
      await this.services.pluginStore.collect()
      await this.services.skills.collect()
    } catch (error) {
      this.log.warn('Skill 环境回收失败', error)
    }
  }

  /** 应用 ready 后的预热入口。 */
  public warmup(): Promise<void> {
    return this.startup.run([
      () => this.primeShellEnvironment(),
      () => this.collectSkillEnvironments(),
      // 必须在创建主窗口前确认应用私有凭据目录可用，避免带着不可持久化的登录态运行。
      () => this.services.cloudAccountService.ensureCredentialStorageAccess(),
      () => this.services.productAnalyticsConsent.start(),
      // Hook localhost 入口常驻以返回清晰登录提示；调度和操作能力仍只在认证后恢复。
      () => this.accountRuntime.start(),
      () => this.services.memoryService.capture.start(),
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
    const closedPreview = Promise.allSettled([this.services.browserPreviewService.close()])
    const closedInspection = Promise.allSettled([this.services.runtimeInspection.close()])
    const closedAssistance = Promise.allSettled([this.services.assistanceService.close()])
    const closedMemory = Promise.allSettled([this.services.memoryService.capture.close()])
    const closedConversation = Promise.allSettled([this.services.conversationRuntime.close()])
    const closedCli = Promise.allSettled([this.services.cliService.dispose()])
    const closedAttachments = Promise.allSettled([this.services.attachmentService.close()])
    const closedEnvironment = Promise.allSettled([shellEnvironment.dispose()])
    const closedConsent = Promise.allSettled([this.services.productAnalyticsConsent.dispose()])
    this.accountRuntime.dispose()
    const shutdown = createMainServiceShutdown([
      { name: '初始化收尾', dispose: () => stoppedWarmup },
      {
        name: '自动记忆',
        dispose: async () => {
          const [result] = await closedMemory
          if (result.status === 'rejected') throw result.reason
        },
      },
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
        name: '原生短命令',
        dispose: async () => {
          const [result] = await closedCli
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
      { name: '插件安装', dispose: () => this.services.plugins.dispose() },
      { name: '桌面控制', dispose: () => this.services.computer.dispose() },
      { name: '后台命令', dispose: () => this.services.shellHosts.dispose() },
      {
        name: '画中画取帧',
        dispose: async () => {
          const [result] = await closedPreview
          if (result.status === 'rejected') throw result.reason
        },
      },
      // 同理，聊天会话关停、取帧流停下后才释放浏览器运行时：外部浏览器随会话一起收。
      { name: '浏览器运行时', dispose: () => this.services.browserService.close() },
      {
        name: '辅助模型任务',
        dispose: async () => {
          const [result] = await closedAssistance
          if (result.status === 'rejected') throw result.reason
        },
      },
      // 执行生产者停止后让 renderer 完成 beforeunload；存储、恢复确认与日志仍保持可用。
      { name: '应用窗口', dispose: this.closeWindows },
      { name: '聊天写入', dispose: () => this.services.historyService.close() },
      { name: '聊天恢复日志', dispose: () => this.services.streamRecoveryStore.close() },
      {
        name: '附件文件',
        dispose: async () => {
          const [result] = await closedAttachments
          if (result.status === 'rejected') throw result.reason
        },
      },
      { name: '工作区上下文', dispose: () => this.services.workspaceRootService.close() },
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
        dispose: () => this.services.cloudAccountService.flushProductAnalytics(true),
      },
    ])
    await shutdown()
  }
}
