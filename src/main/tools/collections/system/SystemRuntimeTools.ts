import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../ToolTypes'
import { requiredResultLimit } from '../../utils/ToolInputBoundHelper'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
} from '../../utils/CommandExecutionPolicyHelper'
import { globalSearchBaseSchema, refineContentSearchInput } from './SystemToolHelpers'

// 列出系统进程，用于排查 dev server、watcher、高 CPU/内存等运行态问题。
const listProcesses: VelaTool<{
  limit: number
  pid?: number
  name?: string
  commandContains?: string
  user?: string
  onlyCurrentUser?: boolean
  minCpuPercent?: number
  minMemoryMB?: number
  includeCwd?: boolean
}> = {
  description:
    '列出当前系统进程，适合排查 dev server、重复启动、异常高 CPU 或高内存进程。' +
    '默认不解析 cwd；只有在明确需要时再开启 includeCwd，因为这会更慢。',
  schema: z.object({
    limit: requiredResultLimit(100, '最多返回多少个进程'),
    pid: z.number().int().positive().optional().describe('可选的精确 pid 过滤'),
    name: z.string().min(1).optional().describe('按进程名模糊过滤，例如 node、python、vite'),
    commandContains: z.string().min(1).optional().describe('按完整命令行关键字模糊过滤'),
    user: z.string().min(1).optional().describe('只返回指定用户的进程'),
    onlyCurrentUser: z.boolean().optional().describe('是否只返回当前用户的进程'),
    minCpuPercent: z
      .number()
      .min(0)
      .max(10_000)
      .optional()
      .describe('只返回 CPU 占用不低于该值的进程'),
    minMemoryMB: z
      .number()
      .min(0)
      .max(1024 * 1024)
      .optional()
      .describe('只返回内存占用不低于该值的进程，单位 MB'),
    includeCwd: z
      .boolean()
      .optional()
      .describe('是否补充进程 cwd；开启后会更慢，但更适合做项目归属排查'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    {
      limit,
      pid,
      name,
      commandContains,
      user,
      onlyCurrentUser,
      minCpuPercent,
      minMemoryMB,
      includeCwd,
    },
    ctx
  ) => {
    // minMemoryMB 是工具层友好单位，system provider 需要字节数。
    const processes = await ctx.system.listProcesses({
      limit,
      pid,
      name,
      commandContains,
      user,
      onlyCurrentUser,
      minCpuPercent,
      minMemoryBytes:
        typeof minMemoryMB === 'number' ? Math.round(minMemoryMB * 1024 * 1024) : undefined,
      includeCwd,
    })

    return {
      // count 让调用方不用展开进程列表也能判断命中数量。
      count: processes.length,
      processes,
    }
  },
}

// 列出监听中的 TCP 端口，用于定位端口被哪个进程占用。
const listOpenPorts: VelaTool<{
  limit: number
  pid?: number
  processName?: string
  port?: number
  ports?: number[]
  rangeStart?: number
  rangeEnd?: number
  includeCwd?: boolean
}> = {
  description:
    '列出当前监听中的 TCP 端口，适合排查 3000、5173、8000、8080 等端口被谁占用。' +
    '默认会返回进程名和命令；开启 includeCwd 后还能帮助判断它属于哪个项目。',
  schema: z
    .object({
      limit: requiredResultLimit(50, '最多返回多少个端口结果'),
      pid: z.number().int().positive().optional().describe('只看某个 pid 占用的端口'),
      processName: z.string().min(1).optional().describe('按进程名模糊过滤'),
      port: z.number().int().positive().max(65535).optional().describe('查询单个端口'),
      ports: z
        .array(z.number().int().positive().max(65535))
        .max(20)
        .optional()
        .describe('查询多个精确端口'),
      rangeStart: z.number().int().positive().max(65535).optional().describe('端口范围起点'),
      rangeEnd: z.number().int().positive().max(65535).optional().describe('端口范围终点'),
      includeCwd: z.boolean().optional().describe('是否补充端口所属进程的 cwd'),
    })
    .superRefine((value, refinementContext) => {
      if (
        typeof value.rangeStart === 'number' &&
        typeof value.rangeEnd === 'number' &&
        value.rangeStart > value.rangeEnd
      ) {
        // 范围查询必须是从小到大，避免 provider 层收到无效区间。
        refinementContext.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rangeEnd'],
          message: 'rangeEnd 必须大于或等于 rangeStart',
        })
      }
    }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    { limit, pid, processName, port, ports, rangeStart, rangeEnd, includeCwd },
    ctx
  ) => {
    // 端口过滤条件全部透传给 system provider；includeCwd 会额外做进程归属查询。
    const entries = await ctx.system.listOpenPorts({
      limit,
      pid,
      processName,
      port,
      ports,
      rangeStart,
      rangeEnd,
      includeCwd,
    })

    return {
      // count 用来快速判断是否有端口命中。
      count: entries.length,
      ports: entries,
    }
  },
}

// 工作区外的全局搜索工具，既能搜路径也能搜文本内容。
const globalSearch: VelaTool<{
  query: string
  mode?: 'paths' | 'content'
  rootPath?: string
  limit: number
  maxDepth: number
  entryTypes?: Array<'file' | 'directory'>
  pathMatchMode?: 'contains' | 'exact' | 'fuzzy'
  extensions?: string[]
  caseSensitive?: boolean
  regex?: boolean
  maxResultsPerFile?: number
  includeHidden?: boolean
  unrestricted?: boolean
}> = {
  description:
    '在工作区之外做全局搜索。' +
    '可按路径名搜索文件和目录，也可按内容搜索文本文件；省略 rootPath 时默认从用户主目录开始做真正的全局搜索。' +
    '只有在你明确想把范围收窄到某个目录时，才传 rootPath。' +
    '默认会跳过隐藏目录、Library、node_modules 等重目录；用户明确要搜 App 内部、缓存或系统式目录时，可传 unrestricted=true 完全放开跳过规则。' +
    '必须显式传入 limit 和 maxDepth；content 模式还必须传 maxResultsPerFile。' +
    '路径搜索默认使用模糊匹配，适合在不知道项目具体位置时先全局定位目标目录、文件或关键词。',
  schema: z
    .object({
      ...globalSearchBaseSchema,
      mode: z
        .enum(['paths', 'content'])
        .optional()
        .describe('搜索模式：paths 搜路径，content 搜文件内容；默认是 paths'),
      maxResultsPerFile: z
        .number()
        .int()
        .positive()
        .max(20)
        .optional()
        .describe('content 模式必填：每个文件最多返回多少个匹配；paths 模式会忽略该字段'),
    })
    .superRefine(refineContentSearchInput),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    // refineContentSearchInput 已确保 content 模式下 maxResultsPerFile 等参数齐全。
    return ctx.system.globalSearch(input)
  },
}

// 执行系统命令的高权限工具；会先分析命令风险和是否应后台运行。
const runSystemCommand: VelaTool<{
  command: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
  maxOutputChars?: number
  parallel?: boolean
}> = {
  description:
    '执行系统级命令，不受当前工作区根目录限制；在需要时也可启动长期运行的本地服务。' +
    '默认命令串行执行；只有用户要求并行、且多条命令彼此独立时，才为每条命令传 parallel: true。' +
    '默认每路 stdout/stderr 保留最后 8000 字符，输出被截断时会返回完整输出 logPath；需要更多上下文时显式传 maxOutputChars。',
  schema: z.object({
    command: z.string().min(1).describe('要执行的 shell 命令'),
    cwd: z
      .string()
      .optional()
      .describe('可选的工作目录；支持绝对路径，或在已有激活工作区时使用相对路径'),
    timeoutMs: z.number().int().positive().max(600000).optional().describe('超时时间，单位毫秒'),
    background: z
      .boolean()
      .optional()
      .describe('是否以后台方式启动命令，适合 dev server、watcher 或端口转发'),
    maxOutputChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe('每路 stdout/stderr 最多返回多少字符；默认 8000，最大 50000'),
    parallel: z
      .boolean()
      .optional()
      .describe(
        '显式允许该命令与其他 parallel=true 的独立短命令并发执行；不要用于写文件、危险命令、长期服务或互相依赖的命令'
      ),
  }),
  permissions: ['process:exec:unsafe'],
  isConcurrencySafe: isParallelCommandExecutionSafe,
  execute: async ({ command, cwd, timeoutMs, background, maxOutputChars }, ctx) => {
    // 先做静态分析：识别危险命令、端口、长期运行命令和是否需要确认。
    const plan = analyzeCommandExecution(command)
    // 用户显式 background=true 优先；否则按命令分析结果自动决定是否后台启动。
    const shouldRunInBackground =
      background === true || (background !== false && plan.shouldStartInBackground)

    if (shouldRunInBackground && !ctx.system.canStartBackgroundCommands()) {
      // 当前环境不允许启动长期进程时，直接阻止后台命令。
      throw new AppError('PERMISSION', '当前未允许模型启动长期运行的命令。')
    }

    if (plan.shouldRequestConfirmation) {
      if (!ctx.execution) {
        // 需要用户确认但没有 execution 上下文时，不能绕过确认直接执行。
        throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求命令确认。')
      }

      // 高风险或长期命令执行前，把原因和后台运行意图展示给用户确认。
      await ctx.execution.awaitConfirmation(
        buildBackgroundCommandConfirmationMessage(command, plan, '系统环境', shouldRunInBackground),
        ctx.abortSignal
      )
    }

    // 真正执行命令；plan.isDangerous 会传给 provider 用于审计/策略处理。
    const result = await ctx.system.runCommand(
      command,
      {
        cwd,
        timeoutMs,
        background: shouldRunInBackground,
        maxOutputChars,
      },
      plan.isDangerous
    )
    if (!result.backgroundProcess) {
      // 普通命令直接返回 stdout/stderr/exitCode 等执行结果。
      return result
    }

    // 后台命令补充静态分析出的端口、原因和是否自动转后台，方便后续追踪。
    return {
      ...result,
      backgroundProcess: {
        ...result.backgroundProcess,
        ports: plan.ports,
        reason: plan.reason,
        autoStarted: plan.shouldStartInBackground && background !== true,
      },
    }
  },
}

// 刷新 shell 环境缓存，常在刚安装 CLI 或 PATH 变化后使用。
const refreshShellEnvironment: VelaTool<Record<string, never>> = {
  description:
    '刷新当前登录 shell 环境缓存，重新载入 PATH 和其他环境变量。' +
    '在刚安装命令行工具、修改 shell 配置或发现命令缺失后使用。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    if (!ctx.system.canRefreshShellEnvironment()) {
      // 部分宿主环境不允许主动刷新登录 shell，需要显式阻止。
      throw new AppError('PERMISSION', '当前未允许模型主动刷新 shell 环境。')
    }

    // 由 system provider 重新加载 PATH 和 shell 环境变量。
    return ctx.system.refreshShellEnvironment()
  },
}

// 列出当前产品启动过的后台任务，用于追踪 dev server/watch 命令是否还活着。
const listBackgroundTasks: VelaTool<{
  limit?: number
  onlyRunning?: boolean
}> = {
  description:
    '查看由当前产品启动过的后台任务。' +
    '适合排查 dev server、watcher、端口占用和长期运行命令是否仍然存活。',
  schema: z.object({
    limit: z.number().int().positive().max(100).optional().describe('最多返回多少个后台任务'),
    onlyRunning: z.boolean().optional().describe('是否只返回当前仍在运行的后台任务'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ limit, onlyRunning }, ctx) => {
    // onlyRunning 可过滤掉已结束的历史任务。
    const tasks = await ctx.system.listBackgroundTasks({ limit, onlyRunning })

    return {
      // count 给调用方提供轻量摘要。
      count: tasks.length,
      tasks,
    }
  },
}

// 系统运行态工具注册表。
const systemRuntimeTools = {
  list_processes: listProcesses,
  list_open_ports: listOpenPorts,
  global_search: globalSearch,
  refresh_shell_environment: refreshShellEnvironment,
  list_background_tasks: listBackgroundTasks,
  run_system_command: runSystemCommand,
}

export { systemRuntimeTools }
