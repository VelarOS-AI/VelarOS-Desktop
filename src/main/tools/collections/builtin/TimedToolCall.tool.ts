import { z } from 'zod'

import { SerialToolChainToolName, TimedToolCallToolName } from '@velaros/agent-runtime'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

const MaxTimedToolCallTimeoutMs = 10 * 60 * 1_000
const MaxToolChainSteps = 12

const timedToolCallSchema = z.object({
  toolName: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe(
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
        notes: [
          `最大 ${MaxTimedToolCallTimeoutMs}ms。超时后会触发目标工具 abort signal，并把 timeout 结果返回给模型。`,
        ],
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

const toolChainStepSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .describe(
      parameterDescription({
        description: '可选步骤 ID，便于在链式结果里定位。',
      })
    ),
  toolName: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe(
      parameterDescription({
        description: '要调用的当前轮可见工具名。',
        notes: [
          '不要把 call_tool_chain 或 call_tool_with_timeout 放进链里；每个步骤已经支持 timeoutMs。',
        ],
      })
    ),
  args: z
    .record(z.string(), z.unknown())
    .default({})
    .describe(
      parameterDescription({
        description: '传给本步骤目标工具的参数对象。',
      })
    ),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(MaxTimedToolCallTimeoutMs)
    .optional()
    .describe(
      parameterDescription({
        description: '本步骤最长执行时间，单位毫秒；不填则使用 defaultTimeoutMs。',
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
        description: '为什么需要执行这个步骤。',
      })
    ),
})

const toolChainSchema = z.object({
  steps: z
    .array(toolChainStepSchema)
    .min(1)
    .max(MaxToolChainSteps)
    .describe(
      parameterDescription({
        description: '按顺序执行的工具调用步骤。',
        notes: [`最多 ${MaxToolChainSteps} 步；所有步骤必须是当前轮已经可见的具体工具。`],
      })
    ),
  defaultTimeoutMs: z
    .number()
    .int()
    .min(1)
    .max(MaxTimedToolCallTimeoutMs)
    .default(60000)
    .describe(
      parameterDescription({
        description: '步骤默认最长执行时间，单位毫秒。',
      })
    ),
  stopOnError: z
    .boolean()
    .default(true)
    .describe(
      parameterDescription({
        description: '某一步失败时是否立即停止后续步骤。',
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
        description: '为什么这批工具调用可以安全地串成一次链式执行。',
      })
    ),
})

type ToolChainInput = z.infer<typeof toolChainSchema>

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

const callToolChain: VelaTool<ToolChainInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '按顺序执行一组当前可见工具调用。',
    suitable: [
      '多步操作已经明确，不需要等模型读取上一步结果才能决定下一步。',
      '希望减少多轮模型往返，同时保留每个具体工具的前端 start/done 展示。',
    ],
    forbidden: [
      '不要用于后一步参数依赖前一步输出的场景。',
      '不要把控制流工具作为步骤；使用步骤自己的 timeoutMs。',
    ],
    protocol: [
      '按真实依赖顺序填写 steps。',
      '给可能等待的步骤设置 timeoutMs，或设置 defaultTimeoutMs。',
      '默认 stopOnError=true；只有后续步骤与失败步骤互不依赖时才设为 false。',
      '链式执行结果返回后，由模型根据 steps 汇总决定是否继续下一轮。',
    ],
    usage: [
      '传 steps、defaultTimeoutMs、stopOnError；每个 step 包含 toolName、args、可选 timeoutMs。',
    ],
    examples: [
      '连续检查：call_tool_chain({ steps: [{ toolName: "velaros_workspace_read", args: { path: "package.json" } }, { toolName: "velaros_workspace_search", args: { query: "ToolExecutor" } }], defaultTimeoutMs: 10000 })。',
    ],
    notes: ['这是受控串行执行入口；每个步骤仍会作为独立具体工具调用展示。'],
  }),
  schema: toolChainSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${SerialToolChainToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
}

const timedToolCallTools = {
  [TimedToolCallToolName]: callToolWithTimeout,
  [SerialToolChainToolName]: callToolChain,
}

export { timedToolCallTools }
