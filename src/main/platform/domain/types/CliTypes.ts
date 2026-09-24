import type { ShellCommandResult } from '@velaros-ai/velaros/shell'

/** 宿主声明的原生 argv 调用；输入与环境都不经 Shell 字符串拼接。 */
export interface CliCommandRequest {
  targetId?: string
  executable: string
  args?: readonly string[]
  cwd?: string
  env?: Record<string, string | undefined>
  input?: string
  timeoutMs?: number
  signal?: AbortSignal
}

/** 当前 Platform 的执行回执，附带产品目标与原生参数。 */
export interface CliCommandResult extends ShellCommandResult {
  targetId?: string
  executable: string
  args: string[]
}

export type CliRunner = (request: CliCommandRequest) => Promise<CliCommandResult>
