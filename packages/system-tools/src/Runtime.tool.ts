import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
} from '@velaros/core/utils/CommandExecutionPolicy'
import {
  renderParameterDescription as parameterDescription,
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
    description: '列出本机监听中的 TCP 端口。',
    suitable: [
      '排查本机端口被哪个进程占用，或确认 dev server 是否已经监听。',
      '需要用 includeCwd 把监听端口和项目目录关联起来。',
    ],
    forbidden: [
      '不要用它杀进程或修改系统状态；本工具只查询。',
      '不要在没有 limit 的情况下做开放式端口枚举。',
    ],
    usage: [
      '传 limit，并按线索组合 port、ports、pid、processName 或端口范围过滤。',
      '需要项目归属证据时开启 includeCwd。',
    ],
    examples: ['查询 5173 是否被占用：list_open_ports({ port: 5173, limit: 10, includeCwd: true })。'],
    notes: ['includeCwd 查询成本较高，只在需要项目归属证据时开启。'],
  }),
  schema: z
    .object({
      limit: requiredResultLimit(
        50,
        parameterDescription({
          description: '最多返回的端口结果数。',
          usage: ['用于限制返回体积。'],
        })
      ),
      pid: z.number().int().positive().optional().describe(
        parameterDescription({
          description: '进程 pid 过滤器。',
          usage: ['只查看指定进程监听的端口。'],
        })
      ),
      processName: z.string().min(1).optional().describe(
        parameterDescription({
          description: '进程名过滤器。',
          usage: ['按进程名做模糊过滤。'],
        })
      ),
      port: z.number().int().positive().max(65535).optional().describe(
        parameterDescription({
          description: '单个精确端口。',
          usage: ['排查已知端口时传入。'],
        })
      ),
      ports: z
        .array(z.number().int().positive().max(65535))
        .max(20)
        .optional()
        .describe(
          parameterDescription({
            description: '多个精确端口。',
            usage: ['一次查询多个已知端口，最多 20 个。'],
          })
        ),
      rangeStart: z.number().int().positive().max(65535).optional().describe(
        parameterDescription({
          description: '端口范围起点。',
          usage: ['与 rangeEnd 一起使用。'],
        })
      ),
      rangeEnd: z.number().int().positive().max(65535).optional().describe(
        parameterDescription({
          description: '端口范围终点。',
          usage: ['必须大于或等于 rangeStart。'],
        })
      ),
      includeCwd: z.boolean().optional().describe(
        parameterDescription({
          description: '是否补充进程 cwd。',
          usage: ['需要判断端口所属项目时传 true。'],
          notes: ['查询成本高于普通端口列表。'],
        })
      ),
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
    description: '在系统磁盘上搜索路径或文件内容。',
    suitable: [
      '需要跨工作区、跨用户目录或在未知项目位置搜索文件路径或文本内容。',
      '需要搜索当前 workspace 工具不可访问的系统路径。',
    ],
    forbidden: [
      '不要在当前项目内替代 workspace list/search；已挂载仓库优先用 workspace inspect。',
      '不要省略 rootPath 从用户主目录做大范围搜索，除非用户明确要求。',
    ],
    protocol: [
      '先确定搜索目标是路径还是正文，再选择 mode=paths 或 mode=content。',
      '优先设置 rootPath、maxDepth、extensions 或 entryTypes 缩小范围。',
      'content 模式必须设置 maxResultsPerFile，并对大范围搜索保持较小 limit。',
    ],
    usage: [
      '路径搜索传 query、mode=paths、rootPath、limit、maxDepth。',
      '正文搜索传 query、mode=content、rootPath、limit、maxDepth、maxResultsPerFile。',
    ],
    examples: ['在 /Users/mac/projects 下找 package.json：global_search({ query: "package.json", mode: "paths", rootPath: "/Users/mac/projects", limit: 20, maxDepth: 4 })。'],
    notes: ['结果来自系统搜索，不带 workspace revision；用于编辑前仍需用对应读取工具确认内容。'],
  }),
  schema: z
    .object({
      ...globalSearchBaseSchema,
      mode: z
        .enum(['paths', 'content'])
        .optional()
        .describe(
          parameterDescription({
            description: '搜索模式。',
            values: [
              'paths：按路径字符串搜索；适合找文件名、目录名和路径片段。',
              'content：按文件正文搜索；必须同时提供 maxResultsPerFile。',
            ],
            usage: ['省略时默认 paths。'],
          })
        ),
      maxResultsPerFile: z
        .number()
        .int()
        .positive()
        .max(20)
        .optional()
        .describe(
          parameterDescription({
            description: '每个文件最多返回的正文匹配数。',
            usage: ['mode=content 时必填。'],
            notes: ['mode=paths 时忽略。'],
          })
        ),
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
    description: '在系统 shell 中执行命令。',
    suitable: [
      '执行系统诊断、跨目录探测、工具安装后检查或不属于当前项目的命令。',
      '需要在 session 工区或任意绝对 cwd 下运行一次性脚本或查看系统状态。',
    ],
    forbidden: [
      '不要用它替代当前项目的构建、测试、lint 或 git 操作；项目内命令优先用 workspace run_command。',
      '不要执行危险写命令、长期服务或重复命令，除非已有用户意图或确认。',
    ],
    protocol: [
      '先判断命令是否属于当前项目；属于当前项目时改用 workspace-execute。',
      '涉及长期服务、危险命令或可能破坏数据的命令时走确认流程。',
      '输出可能很长时设置 maxOutputChars，并用返回的 logPath 继续读取完整日志。',
    ],
    usage: [
      '传 command；需要特定目录时传 cwd。',
      '短命令等待返回；长期服务传 background=true 或由策略自动转后台。',
    ],
    examples: ['检查系统 git 是否可见：run_command({ command: "git --version", maxOutputChars: 2000 })。'],
    notes: ['本工具不会切换 active workspace；cwd 指向其它项目也只是系统命令工作目录。'],
  }),
  schema: z.object({
    command: z.string().min(1).describe(
      parameterDescription({
        description: '要执行的 shell 命令。',
        usage: ['写成当前平台 shell 可直接执行的命令文本。'],
      })
    ),
    cwd: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选系统工作目录。',
          usage: ['需要指定执行目录时传入。'],
          notes: ['不会切换 active workspace。'],
        })
      ),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(600000)
      .optional()
      .describe(
        parameterDescription({
          description: '命令超时时间。',
          usage: ['单位毫秒，最大 600000。'],
        })
      ),
    background: z.boolean().optional().describe(
      parameterDescription({
        description: '是否后台启动命令。',
        usage: ['长期服务或 watch 命令传 true。'],
      })
    ),
    maxOutputChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe(
        parameterDescription({
          description: 'stdout/stderr 的返回字符上限。',
          usage: ['输出较多时显式设置，最大 50000。'],
        })
      ),
    parallel: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '是否声明命令可并发。',
          usage: ['只给独立短命令传 true。'],
          notes: ['写文件、危险命令或长期服务不要并发。'],
        })
      ),
    allowRepeat: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '是否允许重复运行同一命令。',
          usage: ['用户明确要求重复执行时传 true。'],
        })
      ),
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
    description: '刷新登录 shell 环境缓存。',
    suitable: [
      '刚安装 CLI、修改 shell 配置或发现 PATH 中缺少命令后重新加载环境。',
      '需要让后续系统命令看到最新 PATH 和环境变量。',
    ],
    forbidden: [
      '不要把它当作命令存在性检查；检查命令可用性用 inspect_system_environment。',
      '不要在宿主环境未允许刷新 shell 时反复调用。',
    ],
    protocol: [
      '先确认缺失命令或 PATH 变化，再刷新 shell 环境。',
      '刷新后用 inspect_system_environment 或 run_command 验证目标命令是否可见。',
    ],
    usage: ['调用时传空对象。'],
    examples: ['安装 bun 后刷新：refresh_shell_environment({})。'],
    notes: ['刷新结果取决于宿主 system provider；不保证修改用户 shell 配置文件。'],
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
    description: '列出当前产品启动过的后台任务。',
    suitable: [
      '确认当前产品启动的 dev server、watcher 或长任务是否仍在运行。',
      '排查后台任务对应的端口、日志路径和退出状态。',
    ],
    forbidden: [
      '不要用它查看系统所有进程；本工具只列出产品记录的后台任务。',
      '不要把历史任务视为当前运行状态；需要时传 onlyRunning=true。',
    ],
    protocol: [
      '排查服务是否活着时先传 onlyRunning=true。',
      '需要查看失败原因时结合返回的日志路径或 read_recent_logs 继续诊断。',
    ],
    usage: ['传 limit 控制结果数量；传 onlyRunning=true 过滤已结束任务。'],
    examples: ['查看仍在运行的后台服务：list_background_tasks({ onlyRunning: true, limit: 20 })。'],
    notes: ['任务列表来自当前产品记录，不代表系统进程全集。'],
  }),
  schema: z.object({
    limit: z.number().int().positive().max(100).optional().describe(
      parameterDescription({
        description: '最多返回的后台任务数。',
        usage: ['用于限制返回体积，最大 100。'],
      })
    ),
    onlyRunning: z.boolean().optional().describe(
      parameterDescription({
        description: '是否只返回运行中的任务。',
        usage: ['排查服务是否仍活着时传 true。'],
      })
    ),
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
