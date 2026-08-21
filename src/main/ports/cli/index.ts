/** Host 只导出 Agent Engines 与 CLI Connectors 共同使用的窄 CLI 进程端口。 */
export { CliExecutionError, formatCliError } from './errors'
export { probeCliConnector } from './probe'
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
