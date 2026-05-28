import { z } from 'zod'

import { TimedToolCallToolName } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

const MaxTimedToolCallTimeoutMs = 10 * 60 * 1_000

const timedToolCallSchema = z.object({
  toolName: z.string().trim().min(1).max(160).describe(
    parameterDescription({
      description: '要调用的当前轮可见工具名。',
      notes: ['只能调用本轮模型 schema 中已经暴露的工具；不能调用 call_tool_with_timeout 自身。'],
    })
  ),
  args: z
    .record(z.string(), z.unknown())
    .default({})
    .describe(
      parameterDescription({
        description: '传给目标工具的参数对象。',
        notes: ['必须符合目标工具自己的 schema。'],
      })
    ),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(MaxTimedToolCallTimeoutMs)
    .describe(
      parameterDescription({
        description: '目标工具最长执行时间，单位毫秒。',
        notes: [`最大 ${MaxTimedToolCallTimeoutMs}ms。超时后会触发目标工具 abort signal，并把 timeout 结果返回给模型。`],
      })
    ),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .optional()
    .describe(
      parameterDescription({
        description: '为什么要给这次嵌套调用设置超时。',
      })
    ),
})

type TimedToolCallInput = z.infer<typeof timedToolCallSchema>

const callToolWithTimeout: VelaTool<TimedToolCallInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '用显式超时包装一次当前可见工具调用。',
    suitable: ['目标工具可能等待较久，但到点后需要把控制权还给模型继续判断。'],
    forbidden: ['不要调用自身；不要用它绕过未暴露、未授权或当前模式不可用的工具。'],
    protocol: [
      '选择当前轮已经可见的目标工具。',
      '设置具体 timeoutMs。',
      '超时结果返回后，由模型决定重试、改用 wait_for_observation、后台化命令或终止路径。',
    ],
    usage: ['传 toolName、args、timeoutMs；args 必须符合目标工具 schema。'],
    examples: [
      '包住短等待：call_tool_with_timeout({ toolName: "wait_for_observation", args: { reason: "server boot", target: { kind: "port", port: 5173, expected: "open" }, timeoutMs: 10000 }, timeoutMs: 12000 })。',
    ],
    notes: ['这是受控嵌套调用入口；执行结果会作为本工具的 tool result 返回给模型。'],
  }),
  schema: timedToolCallSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${TimedToolCallToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
}

const timedToolCallTools = {
  [TimedToolCallToolName]: callToolWithTimeout,
}

export { timedToolCallTools }
