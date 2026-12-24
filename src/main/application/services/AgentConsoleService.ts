import { createConsoleModule } from '@velaros-ai/host-runtime/ConsoleModule'
import type { OperationModuleDefinition } from '@velaros-ai/velaros/kernel'
import type { ShellHostRegistryApi } from './ShellHostRegistry'

export function createAgentConsoleModule(
  shells: Pick<
    ShellHostRegistryApi,
    'startConsoleCommand' | 'listBackgroundTasks' | 'readConsoleOutput' | 'terminateBackgroundTask'
  >,
  sessionId: string,
  cwd: string
): OperationModuleDefinition {
  return createConsoleModule({
    sessionId,
    owner: 'invocation',
    start: (sessionId, command) => shells.startConsoleCommand({ sessionId, cwd, command }),
    list: (sessionId) => shells.listBackgroundTasks({ sessionId }),
    read: (sessionId, taskId, cursor) =>
      shells.readConsoleOutput({ sessionId, taskId, ...(cursor === undefined ? {} : { cursor }) }),
    stop: (sessionId, taskId) => shells.terminateBackgroundTask({ sessionId, taskId, force: true }),
  })
}
