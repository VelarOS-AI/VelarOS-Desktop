import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
} from '@velaros/core/utils/CommandExecutionPolicy'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import { requiredResultLimit } from '@velaros/core/utils/ToolInputBounds'

import { globalSearchBaseSchema, refineContentSearchInput } from './Helpers'
import type { VelaTool } from './Types'

// listProcesses 工具实现已删除（审查报告 m12 死代码清理）：注册表里不再登记，
// 也没有任何 SystemTools.ts re-export，请通过 SystemDomainService.listProcesses
// 或 run_command 工具实现等价能力。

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
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '列出当前监听中的 TCP 端口，适合排查 3000、5173、8000、8080 等端口被谁占用。' +
      '默认会返回进程名和命令；开启 includeCwd 后还能帮助判断它属于哪个项目。',
  }),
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
        isNumber(value.rangeStart) &&
        isNumber(value.rangeEnd) &&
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

// 全局磁盘搜索：paths/content；仓库内目录发现优先用路径过滤类能力。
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
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '在磁盘上按路径名（paths 模式）或文件内容（content 模式）搜索；范围由 rootPath + maxDepth 决定，不限于当前会话的内核工作区。' +
      '【选型】在已挂载的仓库里找目录/文件名，优先使用路径列出与过滤能力；只有需要跨用户目录、多克隆副本或工作区外路径时再用本工具。' +
      '【rootPath】省略时从用户主目录开始递归，容易又大又慢；搜当前项目时请传绝对路径或相对于活跃工作区的路径，把起点设为仓库根。' +
      '【maxDepth】过小会永远走不到深层目录（例如 …/src/renderer/src/pages），表现为“未找到结果”；路径搜索时常见有效深度为 8–12 或更大，按目录层级收紧或放宽。' +
      'paths 模式匹配的是路径字符串是否包含 query（模糊评分），不是文件正文；content 模式才是正文搜索。' +
      '默认跳过隐藏目录、Library、node_modules 等；只有用户明确要求时再传 unrestricted=true。' +
      '必须显式传入 limit 和 maxDepth；content 模式还必须传 maxResultsPerFile。',
  }),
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
  execute: async (input, ctx) =>
    // refineContentSearchInput 已确保 content 模式下 maxResultsPerFile 等参数齐全。
    ctx.system.globalSearch(input),
}

// 系统级命令执行：不进入 workspace 授权/切换链路，cwd 由系统运行时解析。
const runCommand: VelaTool<{
  command: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
  maxOutputChars?: number
  parallel?: boolean
  allowRepeat?: boolean
}> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '在系统运行环境中执行 shell 命令，不通过工作区命令 runner，也不会因 cwd 指向其它项目而切换工作区。' +
      '适合系统诊断、跨工作区路径、工具安装后探测、环境检查和不属于当前项目的命令。' +
      '需要在当前项目环境中运行构建、测试、lint 或 git 操作时，优先用 workspace-execute 的 velaros_workspace_run_command。' +
      '默认每路 stdout/stderr 保留有限输出；输出较多时显式传 maxOutputChars（最大 50000）。',
  }),
  schema: z.object({
    command: z.string().min(1).describe('要在系统 shell 中执行的命令'),
    cwd: z
      .string()
      .optional()
      .describe('可选系统工作目录；支持绝对路径或由系统运行时解析的相对路径'),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(600000)
      .optional()
      .describe('可选超时时间，单位毫秒'),
    background: z.boolean().optional().describe('是否以后台方式启动命令'),
    maxOutputChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe('每路 stdout/stderr 最多返回多少字符；最大 50000'),
    parallel: z
      .boolean()
      .optional()
      .describe('显式允许独立短命令并发执行；不要用于写文件、危险命令或长期服务'),
    allowRepeat: z
      .boolean()
      .optional()
      .describe('仅当用户明确要求重复运行同一命令时传 true；默认避免重复执行。'),
  }),
  permissions: ['process:exec'],
  capabilities: {
    effectKind: 'execute',
    readScopes: ['system'],
    filesystem: { read: 'system', write: 'system' },
    workspace: {
      requiresActiveProject: false,
      requiresWorkspaceSwitchForExternalCwd: false,
      mutation: 'none',
      arbitraryRead: true,
    },
    process: { execution: 'input-dependent' },
    concurrency: 'input-dependent',
    reason: 'system shell command execution',
  },
  isConcurrencySafe: isParallelCommandExecutionSafe,
  execute: async ({ command, cwd, timeoutMs, background, maxOutputChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const plan = analyzeCommandExecution(command)
    const shouldRunInBackground =
      background || ((background ?? true) && plan.shouldStartInBackground)

    if (shouldRunInBackground && !ctx.system.canStartBackgroundCommands()) {
      throw new AppError('PERMISSION', '当前未允许模型启动长期运行的命令。')
    }

    if (plan.shouldRequestConfirmation) {
      if (!ctx.execution) {
        throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求命令确认。')
      }

      await ctx.execution.awaitConfirmation(
        buildBackgroundCommandConfirmationMessage(
          command,
          plan,
          cwd ?? '系统运行环境',
          shouldRunInBackground
        ),
        ctx.abortSignal,
        { approvalRisk: plan.isDangerous ? 'high' : 'low' }
      )
    }

    const result = await ctx.system.runCommand(
      command,
      { cwd, timeoutMs, background: shouldRunInBackground, maxOutputChars },
      plan.isDangerous
    )

    if (!result.backgroundProcess) {
      return result
    }

    return {
      ...result,
      backgroundProcess: {
        ...result.backgroundProcess,
        ports: plan.ports,
        reason: plan.reason,
        autoStarted: plan.shouldStartInBackground && !background,
      },
    }
  },
}

// 刷新 shell 环境缓存，常在刚安装 CLI 或 PATH 变化后使用。
const refreshShellEnvironment: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '刷新当前登录 shell 环境缓存，重新载入 PATH 和其他环境变量。' +
      '在刚安装命令行工具、修改 shell 配置或发现命令缺失后使用。',
  }),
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
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '查看由当前产品启动过的后台任务。' +
      '适合排查 dev server、watcher、端口占用和长期运行命令是否仍然存活。',
  }),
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

const systemRuntimeTools = {
  run_command: runCommand,
  list_open_ports: listOpenPorts,
  global_search: globalSearch,
  refresh_shell_environment: refreshShellEnvironment,
  list_background_tasks: listBackgroundTasks,
}

export { systemRuntimeTools }
