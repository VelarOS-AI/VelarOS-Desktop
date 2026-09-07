import type { SystemCommandOutputCapture } from '@velaros-ai/system'
import type { SystemProcessOwnership } from '@velaros-ai/system/execution'

/** 外部 Agent 引擎使用的 CLI 进程探针配置，不含安装或产品界面语义。 */
export interface CliProbeDefinition {
  /** 判断已安装的命令参数，默认 ['--version']。exitCode=0 视为已安装。 */
  versionArgs?: readonly string[]
  /** 判断已鉴权的命令参数，如 ['auth', 'status']。不填则不检查鉴权。 */
  authArgs?: readonly string[]
  /**
   * **一次性登录**的命令参数，如 ['auth', 'login'] / ['login']。
   *
   * 语义固定：跑起来会打开浏览器走 OAuth，授权完成后进程自己退出（exitCode=0 即成功）。
   * 凭据全程由 CLI 自己保管——本进程不读 stdout 里的任何 token，也不写任何凭据文件。
   * 不填 = 这个 CLI 没有可由界面代跑的登录命令，只能给引导文案。
   */
  loginArgs?: readonly string[]
  /** 单个探针命令的硬超时，默认 10s。 */
  timeoutMs?: number
}

/** 探针只需要的稳定公共形状；引擎名称与安装流程由引擎描述符自持。 */
export interface CliProbeTarget {
  id: string
  executable: string
  defaultCwd?: string
  defaultEnv?: Record<string, string | undefined>
  probe?: CliProbeDefinition
}

/** 单次 CLI 命令请求。 */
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

/** 单次 CLI 命令结果。 */
export interface CliCommandResult {
  targetId?: string
  executable: string
  args: string[]
  cwd?: string
  exitCode: Nullable<number>
  stdout: string
  stderr: string
  durationMs: number
  timedOut: boolean
  aborted: boolean
  cleanupIncomplete?: boolean
  truncated?: boolean
  capture?: SystemCommandOutputCapture
  ownership?: SystemProcessOwnership
}

export type CliRunner = (request: CliCommandRequest) => Promise<CliCommandResult>

/** 探针状态。 */
export type CliProbeStatus = 'ready' | 'available' | 'missing' | 'unauthenticated' | 'error'
type CliAuthStatus = 'authenticated' | 'unauthenticated' | 'unknown'

/** 探针结果。 */
export interface CliProbeResult {
  targetId: string
  executable: string
  available: boolean
  authStatus: CliAuthStatus
  status: CliProbeStatus
  versionOutput?: string
  authOutput?: string
  error?: string
}
