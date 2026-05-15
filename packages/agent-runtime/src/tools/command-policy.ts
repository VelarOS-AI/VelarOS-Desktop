export type { CommandExecutionPlan } from '@velaros/core/utils/CommandExecutionPolicy'
export {
  analyzeCommandExecution,
  buildBackgroundCommandNotice as buildBackgroundCommandConfirmationMessage,
  buildBackgroundCommandNotice,
  isParallelCommandSafe as isParallelCommandExecutionSafe,
  isParallelCommandSafe,
} from '@velaros/core/utils/CommandExecutionPolicy'
