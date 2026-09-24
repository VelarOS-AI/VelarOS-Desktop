import { createRuntime, createShellCapabilityModule } from '@velaros-ai/velaros'
import { projectCapabilityPorts } from '@velaros-ai/velaros/project'
import { isBoolean, isNonBlankString, isPlainObject, isTrue } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { VelarosRuntime, VelarosRuntimeOptions, VelarosSession } from '@velaros-ai/velaros'
import type { CodeRunnerApi } from '@velaros-ai/script'
import type { ApprovalDecision, ToolConfirmationDecisionOptions } from '@velaros-ai/kernel'

import type {
  ConversationWorkspaceHandle,
  ConversationWorkspaceOptions,
  ConversationControlOptions,
} from '../../domain/types/ConversationTypes'
import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'

/** 工作区装配和空闲控制的资源所有权。 */
interface WorkspaceSessionApi {
  /** 打开可执行模型与工作区操作的主会话。 */
  open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle>
  /** 打开无模型的持久状态控制会话。 */
  openControl(options: ConversationControlOptions): Promise<ConversationWorkspaceHandle>
}

/**
 * 每轮都会用到的模块：合同直接附进运行说明，模型不必先 list / describe；没挂载的由 Platform 忽略。
 * 交互模块也常驻：向用户提问、给选项或表单是对话里的日常动作，现查用法会白跑几轮。
 */
const ResidentModules = ['velaros:project', 'velaros:shell', 'velaros:interaction']

export class WorkspaceSession implements WorkspaceSessionApi {
  public constructor(
    private readonly runner: CodeRunnerApi,
    private readonly shells: ShellHostRegistryApi
  ) {}

  /**
   * 只在公开 ESM 入口装配当前 Platform，保留隔离执行器与模板的包内路径。
   * 命令借用应用共用的宿主：这一轮起的后台任务在运行结束后接着跑，关闭时不释放宿主。
   * 项目会话的 shell 在项目根里跑；系统会话没有项目根，shell 在它的系统工作区里跑，不挂项目模块。
   */
  public async open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle> {
    options.signal.throwIfAborted()
    const root = options.workspace
    const shellRoot = root ?? options.shellRoot
    const memory = options.memory
    let session: VelarosSession | undefined
    let runtime: VelarosRuntime | undefined
    // 审批选项（危险命令的操作身份与风险）随请求交给确认卡；回答是确认卡给的 { approved, message }
    const decide = async (
      message: string,
      signal: AbortSignal,
      detail?: ToolConfirmationDecisionOptions
    ): Promise<ApprovalDecision> => {
      if (!session) throw new AppError('UNAVAILABLE', '会话尚未就绪。')
      const answer = await session.request('confirmation', message, signal, detail)
      const approved = isBoolean(answer) ? answer : isPlainObject(answer) && isTrue(answer.approved)
      const reason = isPlainObject(answer) && isNonBlankString(answer.message) ? answer.message : null
      return { approved, message: approved ? null : reason }
    }
    const confirm = async (
      message: string,
      signal: AbortSignal,
      detail?: ToolConfirmationDecisionOptions
    ): Promise<void> => {
      const decision = await decide(message, signal, detail)
      if (!decision.approved)
        throw new AppError(
          'PERMISSION',
          decision.message ? `用户拒绝了此操作：${decision.message}` : '用户拒绝了此操作。'
        )
    }
    try {
      const modules: NonNullable<VelarosRuntimeOptions['modules']>[number][] = []
      if (shellRoot) {
        const shell = this.shells.host(
          shellRoot,
          options.sandbox ? 'workspace-write' : 'danger-full-access'
        )
        const port = projectCapabilityPorts.shell(
          { ...shell, getRootPath: () => shellRoot },
          options.signal
        )
        modules.push(
          createShellCapabilityModule({
            instanceId: shellRoot,
            shell: port,
            approval: {
              awaitConfirmation: (message, signal = options.signal, detail) =>
                confirm(message, signal, detail),
              awaitConfirmationDecision: (message, signal = options.signal, detail) =>
                decide(message, signal, detail),
            },
          })
        )
      }
      runtime = await createRuntime({
        runner: this.runner,
        workspace: root,
        instructions: options.instructions,
        residentModules: ResidentModules,
        environment: options.environment,
        dataDir: options.dataDir,
        model: options.model,
        modules,
        agents: false,
        search: false,
        memory: memory ? () => memory : false,
        authorize: async (invocation, descriptor, signal) => {
          options.signal.throwIfAborted()
          if (
            descriptor.effects === 'write' &&
            options.confirmationMode === 'ask-every-time' &&
            ['velaros:project', 'velaros:shell'].includes(invocation.binding.moduleId)
          ) {
            await confirm(
              `${invocation.binding.moduleId}.${invocation.operation}\n${JSON.stringify(invocation.input)}`,
              signal
            )
          }
        },
      })
      options.signal.throwIfAborted()
      session = await runtime.openSession(options.sessionId)
      await session.reconcile(options.signal)
      const owner = runtime
      return { session, close: () => owner.close() }
    } catch (error) {
      await runtime?.close()
      throw error
    }
  }

  /** 空闲笔记控制只打开绑定工作区的存储；不配置模型或业务操作。 */
  public async openControl(
    options: ConversationControlOptions
  ): Promise<ConversationWorkspaceHandle> {
    const runtime = await createRuntime({
      runner: this.runner,
      ...options,
      project: false,
      agents: false,
      search: false,
      memory: false,
      context: { maintenance: false },
    })
    try {
      return { session: await runtime.openSession(options.sessionId), close: () => runtime.close() }
    } catch (error) {
      await runtime.close()
      throw error
    }
  }
}
