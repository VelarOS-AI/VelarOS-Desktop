/**
 * 外部 CLI 连接器类型。
 *
 * 统一描述一个第三方命令行工具（gh / lark-cli / gog 等）如何被 agent 使用：
 * 用什么可执行文件、暴露成哪个工具名、如何探测安装与鉴权、缺失时给什么引导。
 * 新接一个 CLI 只需新增一个 CliConnectorDefinition，不改执行链路。
 */

/** 探针定义：怎样判断 CLI 已安装、是否已鉴权。 */
export interface CliConnectorProbe {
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

/** 安装或鉴权引导里的一条可执行命令。 */
interface CliConnectorSetupCommand {
  label: string
  command: string
  /** 仅在这些平台展示（process.platform 值：darwin / win32 / linux）。 */
  platforms?: readonly NodeJS.Platform[]
}

/** 一个安装或鉴权引导步骤。 */
export interface CliConnectorSetupStep {
  title: string
  description?: string
  commands?: readonly CliConnectorSetupCommand[]
  documentationUrl?: string
  nextSteps?: readonly string[]
}

/**
 * CLI 的安装与鉴权引导。探针失败时原样返回给 agent，用于自愈式补齐。
 *
 * **这一族文案单语是对的，别顺手多语化**：读者是 agent 不是人——适配器把整段塞进工具结果让模型
 * 自愈，多语化只会让 token 翻倍、多一份会漂的副本。引擎那一族直通人，所以第四轮把它从这里
 * 结构性删掉了，改走描述符自己的多语引导。
 *
 * 2026-08 逐个消费者查证过：**没有第二个「人」消费者**（三处取值分别是拿去执行、取文档链接、
 * 以及一份过 IPC 但渲染层零消费的投影）。判据与查证清单见
 * docs/agent-engines-blueprint.md 五之九 ③。**改动前提**：哪天真要把它渲染进设置页，
 * 必须先改成多语再渲染，不许直接把中文摆出去。
 */
interface CliConnectorSetup {
  install?: CliConnectorSetupStep
  auth?: CliConnectorSetupStep
}

/** 一个外部 CLI 连接器的声明式定义。 */
export interface CliConnectorDefinition {
  /** 稳定 id，如 'github' / 'lark' / 'gmail'。 */
  id: string
  /** 展示名，如 'GitHub CLI'。 */
  name: string
  /** PATH 上的可执行文件名，如 'gh' / 'lark-cli'。 */
  executable: string
  /** 暴露给 agent 的工具名，如 'github_cli'。 */
  toolName: string
  /** 工具描述，写清楚参数怎么传、典型子命令。 */
  description?: string
  /** 每次调用固定前置的参数（如 gog 的 ['--json']）。 */
  defaultArgs?: readonly string[]
  /** 每次调用注入的环境变量（凭据请走用户 shell/CLI 自身配置，不要写死在这）。 */
  defaultEnv?: Record<string, string | undefined>
  /** 默认工作目录。 */
  defaultCwd?: string
  /** 探针配置；不填则不做安装/鉴权预检。 */
  probe?: CliConnectorProbe
  /** 安装/鉴权引导。 */
  setup?: CliConnectorSetup
  /** 分类能力标签，仅用于展示与筛选。 */
  capabilities?: readonly string[]
}

/**
 * 探针只需要「怎么把这个可执行文件起起来」这几格。
 *
 * 单独立出来是给**非工具型消费者**复用探针层用的（外部 agent 引擎：有 executable/probe/setup，
 * 但不暴露成 agent 工具，因此没有 `toolName`）。`CliConnectorDefinition` 结构上就是它的超集。
 */
export type CliProbeTarget = Pick<
  CliConnectorDefinition,
  'id' | 'executable' | 'defaultCwd' | 'defaultEnv' | 'probe'
>

/** 单次 CLI 命令请求。 */
export interface CliCommandRequest {
  connectorId?: string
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
  connectorId?: string
  executable: string
  args: string[]
  cwd?: string
  exitCode: Nullable<number>
  stdout: string
  stderr: string
  durationMs: number
  timedOut: boolean
  aborted: boolean
}

export type CliRunner = (request: CliCommandRequest) => Promise<CliCommandResult>

/** 探针状态。 */
export type CliProbeStatus = 'ready' | 'available' | 'missing' | 'unauthenticated' | 'error'
export type CliAuthStatus = 'authenticated' | 'unauthenticated' | 'unknown'

/** 探针结果。 */
export interface CliProbeResult {
  connectorId: string
  executable: string
  available: boolean
  authStatus: CliAuthStatus
  status: CliProbeStatus
  versionOutput?: string
  authOutput?: string
  error?: string
}
