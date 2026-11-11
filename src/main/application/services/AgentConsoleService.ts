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

/** 后台进程归真实执行会话，模型参数不能改变归属。 */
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
          sessionId: call.invocation.sessionId,
          cwd,
          command: input.command,
        })
        call.recordEffect('committed')
        return taskSummary(task)
      },
      async list(call: OperationContext): Promise<ConsoleTaskSummary[]> {
        call.signal.throwIfAborted()
        call.recordEffect('none')
        return (await shells.listBackgroundTasks({ sessionId: call.invocation.sessionId })).map(
          taskSummary
        )
      },
      async read(
        input: { taskId: string; cursor?: number },
        call: OperationContext
      ): Promise<{ text: string; cursor: number; droppedChars: number; status: string }> {
        call.signal.throwIfAborted()
        call.recordEffect('none')
        const result = await shells.readConsoleOutput({
          ...input,
          sessionId: call.invocation.sessionId,
        })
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
        const result = await shells.terminateBackgroundTask({
          ...input,
          sessionId: call.invocation.sessionId,
          force: true,
        })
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
