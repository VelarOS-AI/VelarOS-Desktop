/** Host 只导出外部 Agent Engines 使用的窄 CLI 进程端口。 */
export { CliExecutionError, formatCliError } from './errors'
export { probeCliTarget } from './probe'
export { getCliSpawnEnv, runCliCommand } from './runner'
export type {
  CliCommandRequest,
  CliCommandResult,
  CliProbeDefinition,
  CliProbeResult,
  CliProbeStatus,
  CliProbeTarget,
  CliRunner,
} from './types'
