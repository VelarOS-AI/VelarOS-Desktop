import { createCapabilityModule } from '@velaros-ai/velaros'
import type { ShellBackgroundTaskRecord } from '@velaros-ai/velaros/execution/contracts'
import type { OperationContext, OperationModuleDefinition } from '@velaros-ai/velaros/kernel'

import { AgentConsoleCapability } from '../../domain/rules/AgentConsoleCapability'

import type { ShellHostRegistryApi } from './ShellHostRegistry'

interface ConsoleTaskSummary {
  taskId: string
  command: string
  status: string
}

function taskSummary(task: ShellBackgroundTaskRecord): ConsoleTaskSummary {
  return { taskId: task.id, command: task.command, status: task.status }
}

/** 能力绑定宿主会话而非模型给出的身份，子任务共享该工作区的受管后台进程。 */
export function createAgentConsoleModule(
  shells: ShellHostRegistryApi,
  sessionId: string,
  cwd: string
): OperationModuleDefinition {
  return createCapabilityModule({
    surface: AgentConsoleCapability,
    instanceId: sessionId,
    context: (call) => call,
    implementation: {
      async start(input: { command: string }, call: OperationContext): Promise<ConsoleTaskSummary> {
        call.signal.throwIfAborted()
        call.recordEffect('unknown')
        const { task } = await shells.startConsoleCommand({
          sessionId,
          cwd,
          command: input.command,
        })
        call.recordEffect('committed')
        return taskSummary(task)
      },
      async list(call: OperationContext): Promise<ConsoleTaskSummary[]> {
        call.signal.throwIfAborted()
        call.recordEffect('none')
        return (await shells.listBackgroundTasks({ sessionId })).map(taskSummary)
      },
      async read(
        input: { taskId: string; cursor?: number },
        call: OperationContext
      ): Promise<{ text: string; cursor: number; droppedChars: number; status: string }> {
        call.signal.throwIfAborted()
        call.recordEffect('none')
        const result = await shells.readConsoleOutput({ ...input, sessionId })
        return {
          text: result.text,
          cursor: result.cursor,
          droppedChars: result.droppedChars,
          status: result.status,
        }
      },
      async stop(
        input: { taskId: string },
        call: OperationContext
      ): Promise<{ terminated: boolean; status: string; message: string }> {
        call.signal.throwIfAborted()
        call.recordEffect('unknown')
        const result = await shells.terminateBackgroundTask({ ...input, sessionId, force: true })
        call.recordEffect('committed')
        return {
          terminated: result.terminated,
          status: result.statusAfter,
          message: result.message,
        }
      },
    },
  })
}
