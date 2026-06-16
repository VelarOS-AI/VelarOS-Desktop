import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'

export const DEFAULT_TIMEOUT_MS = 10_000
export const DEFAULT_INTERVAL_MS = 1_000
export const MAX_TIMEOUT_MS = 120_000
export const MAX_INTERVAL_MS = 30_000

export const durationTargetSchema = z.object({
  kind: z.literal('duration').describe(
    parameterDescription({
      description: '仅等待指定时长，不检查外部目标。',
    })
  ),
})

export const backgroundTaskTargetSchema = z.object({
  kind: z.literal('background_task'),
  taskId: z.string().min(1).max(160).describe(
    parameterDescription({
      description: '后台任务 id 或命令运行 id。',
    })
  ),
  expected: z
    .enum(['running', 'exited', 'output_includes'])
    .optional()
    .describe(
      parameterDescription({
        description: '要观察的后台任务条件。',
        values: [
          'running：任务仍在运行。',
          'exited：任务已退出。',
          'output_includes：近期输出包含 textIncludes。',
        ],
        notes: ['提供 textIncludes 时默认 output_includes，否则默认 exited。'],
      })
    ),
  textIncludes: z.string().min(1).max(500).optional().describe(
    parameterDescription({
      description: '近期后台输出必须包含的文本。',
      usage: ['expected=output_includes 时使用。'],
    })
  ),
})

export const commandRunTargetSchema = z.object({
  kind: z.literal('command_run'),
  runId: z.string().min(1).max(160).describe(
    parameterDescription({
      description: 'command_runs 返回的命令运行 id。',
    })
  ),
  expected: z
    .enum(['running', 'finished', 'passed', 'failed', 'timed-out'])
    .optional()
    .describe(
      parameterDescription({
        description: '要观察的命令状态。',
        values: [
          'running：仍在运行。',
          'finished：已结束。',
          'passed：成功结束。',
          'failed：失败结束。',
          'timed-out：超时结束。',
        ],
        notes: ['默认 finished。'],
      })
    ),
})

export const portTargetSchema = z.object({
  kind: z.literal('port'),
  port: z.number().int().min(1).max(65_535),
  host: z.string().min(1).max(120).optional().describe(
    parameterDescription({
      description: '可选的本地地址匹配条件。',
      notes: ['例如 127.0.0.1。'],
    })
  ),
  expected: z.enum(['open', 'closed']).describe(
    parameterDescription({
      description: '本地端口期望状态。',
      values: ['open：端口已开放。', 'closed：端口已关闭。'],
    })
  ),
})

export const httpTargetSchema = z.object({
  kind: z.literal('http'),
  url: z.string().url().max(2_000),
  expectedStatus: z.number().int().min(100).max(599).optional(),
  textIncludes: z.string().min(1).max(500).optional().describe(
    parameterDescription({
      description: 'HTTP 响应正文中必须出现的文本。',
    })
  ),
})

export const fileTargetSchema = z.object({
  kind: z.literal('file'),
  path: z.string().min(1).max(1_000).describe(
    parameterDescription({
      description: '要观察的文件路径。',
      usage: [
        '有工作区时传工作区相对路径，或当前工作区 root 内的绝对路径。',
        '无工作区时必须传绝对路径，适合观察 /tmp 等系统 scratch 文件。',
      ],
    })
  ),
  expected: z.enum(['exists', 'modified']).describe(
    parameterDescription({
      description: '文件期望状态。',
      values: ['exists：文件存在。', 'modified：文件在基线时间之后被修改。'],
    })
  ),
  sinceMtimeMs: z.number().finite().nonnegative().optional().describe(
    parameterDescription({
      description: 'expected=modified 的修改时间基线。',
      notes: ['默认等待开始时间。'],
    })
  ),
})

export const browserPageTargetSchema = z.object({
  kind: z.literal('browser_page'),
  expected: z.enum(['loaded', 'url_changed', 'text_visible']).describe(
    parameterDescription({
      description: '浏览器页面期望状态。',
      values: [
        'loaded：页面完成加载。',
        'url_changed：URL 相对基线发生变化。',
        'text_visible：指定文本可见。',
      ],
    })
  ),
  previousUrl: z.string().max(2_000).optional().describe(
    parameterDescription({
      description: 'expected=url_changed 的基线 URL。',
      notes: ['默认第一次观察到的 URL。'],
    })
  ),
  text: z.string().min(1).max(500).optional().describe(
    parameterDescription({
      description: '要等待可见的文本。',
      usage: ['expected=text_visible 时使用。'],
    })
  ),
})

export const waitTargetSchema = z.discriminatedUnion('kind', [
  durationTargetSchema,
  backgroundTaskTargetSchema,
  commandRunTargetSchema,
  portTargetSchema,
  httpTargetSchema,
  fileTargetSchema,
  browserPageTargetSchema,
])

export const waitForObservationSchema = z.object({
  reason: z.string().min(1).max(500).describe(
    parameterDescription({
      description: '为什么需要等待。',
      notes: ['会显示在诊断信息中，应保持具体。'],
    })
  ),
  timeoutMs: z.number().int().min(1).max(MAX_TIMEOUT_MS).optional().describe(
    parameterDescription({
      description: '最长等待时间。',
      notes: [`默认 ${DEFAULT_TIMEOUT_MS}ms。`],
    })
  ),
  intervalMs: z.number().int().min(1).max(MAX_INTERVAL_MS).optional().describe(
    parameterDescription({
      description: '轮询间隔。',
      notes: [`默认 ${DEFAULT_INTERVAL_MS}ms。`],
    })
  ),
  target: waitTargetSchema,
})
