import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'

const MaxTimedToolCallTimeoutMs = 10 * 60 * 1_000

// tool_reflect 的基础形状（toolName/args/timeoutMs/reason）；reflectToolCallSchema 在其上 extend。
const timedToolCallSchema = z.object({
  toolName: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe(
      parameterDescription({
        description: '要反射调用的已授权但当前隐藏(loadable)工具名。',
        notes: ['不能反射 tool_reflect 自身或控制工具；不确定目标 inputSchema 时先 tool_replace 换入看真实 schema，不要猜。'],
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
  // 数量参数一律钳制不拒绝（docs/agent-execution-hardening.md §3）：
  // 旧形状用 `.int().min(1).max()` 硬拒，模型把 timeout 写大一档就整条调用报 schema 错，
  // 而它想表达的只是"给久一点"。钳到上限后语义完全保留，调用照跑。
  timeoutMs: z
    .number()
    .transform((value) =>
      Math.min(MaxTimedToolCallTimeoutMs, Math.max(1, Math.round(value)))
    )
    .describe(
      parameterDescription({
        description: '目标工具最长执行时间，单位毫秒。',
        notes: [
          `最大 ${MaxTimedToolCallTimeoutMs}ms（超出自动钳制到上限，不会因此报错）。超时后会触发目标工具 abort signal，并把 timeout 结果返回给模型。`,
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

export { reflectToolCallSchema }
export type { ReflectToolCallInput }
