import type { ShellEnvironmentApi } from '@velaros-ai/velaros/shell'
import { createRuntime, createShellCapabilityModule } from '@velaros-ai/velaros'
import { createLocalShellHost } from '@velaros-ai/velaros/shell/local'
import { projectCapabilityPorts } from '@velaros-ai/velaros/project'
import { isTrue } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { VelarosRuntime, VelarosRuntimeOptions, VelarosSession } from '@velaros-ai/velaros'
import type { CodeRunnerApi } from '@velaros-ai/script'

import type {
  ConversationWorkspaceHandle,
  ConversationWorkspaceOptions,
  ConversationControlOptions,
} from '../../domain/types/ConversationTypes'

/** 工作区装配和空闲控制的资源所有权。 */
interface WorkspaceSessionApi {
  /** 打开可执行模型与工作区操作的主会话。 */
  open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle>
  /** 打开无模型的持久状态控制会话。 */
  openControl(options: ConversationControlOptions): Promise<ConversationWorkspaceHandle>
}

export class WorkspaceSession implements WorkspaceSessionApi {
  public constructor(
    private readonly runner: CodeRunnerApi,
    private readonly environment?: ShellEnvironmentApi
  ) {}

  /** 只在公开 ESM 入口装配当前 Platform，保留隔离执行器与模板的包内路径。 */
  public async open(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle> {
    options.signal.throwIfAborted()
    const root = options.workspace
    const shell = root
      ? createLocalShellHost({
          cwd: root,
          environment: this.environment,
          processConfinement: {
            mode: options.sandbox ? 'workspace-write' : 'danger-full-access',
            workspaceRoot: root,
          },
        })
      : undefined
    let session: VelarosSession | undefined
    let runtime: VelarosRuntime | undefined
    const confirm = async (message: string, signal: AbortSignal): Promise<void> => {
      if (!session) throw new AppError('UNAVAILABLE', '会话尚未就绪。')
      const answer = await session.request('confirmation', message, signal)
      if (!isTrue(answer)) throw new AppError('PERMISSION', '用户拒绝了此操作。')
    }
    try {
      const modules: NonNullable<VelarosRuntimeOptions['modules']>[number][] = []
      if (root && shell) {
        const port = projectCapabilityPorts.shell(
          {
            getRootPath: () => root,
            runCommand: (command, input, dangerous, signal) =>
              shell.runCommand(command, input, dangerous, signal),
            runObservationCommand: (command, input, signal) =>
              shell.runObservationCommand!(command, input, signal),
            listBackgroundTasks: (input) => shell.listBackgroundTasks(input),
            terminateBackgroundTask: (input) => shell.terminateBackgroundTask(input),
            refreshShellEnvironment: () => shell.refreshShellEnvironment(),
          },
          options.signal
        )
        modules.push(
          createShellCapabilityModule({
            instanceId: root,
            shell: port,
            approval: {
              awaitConfirmation: (message: string, signal = options.signal) =>
                confirm(message, signal),
              awaitConfirmationDecision: async (message: string, signal = options.signal) => {
                await confirm(message, signal)
                return { approved: true, message: null }
              },
            },
          })
        )
      }
      runtime = await createRuntime({
        runner: this.runner,
        workspace: root,
        instructions: options.instructions,
        dataDir: options.dataDir,
        model: options.model,
        modules,
        agents: false,
        search: false,
        memory: false,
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
      return {
        session,
        close: async () => {
          try {
            await owner.close()
          } finally {
            await shell?.dispose()
          }
        },
      }
    } catch (error) {
      try {
        await runtime?.close()
      } finally {
        await shell?.dispose()
      }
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
