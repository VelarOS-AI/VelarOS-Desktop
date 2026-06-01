import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'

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

const reflectToolCallSchema = timedToolCallSchema.extend({
  reason: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe(
      parameterDescription({
        description: '为什么这次不先 page-in，而要通过隐藏代理反射调用该工具。',
      })
    ),
})

type ReflectToolCallInput = z.infer<typeof reflectToolCallSchema>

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

export { reflectToolCallSchema, timedToolCallSchema, toolChainSchema }
export type { ReflectToolCallInput, TimedToolCallInput, ToolChainInput }
