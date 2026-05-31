import { z } from 'zod'

import {
  type SubAgentTypeId,
  SubAgentTypeIds,
} from '@velaros/core/constants/subAgent'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'

const dispatchAgentSchema = z.object({
  subagent_type: z
    .enum(SubAgentTypeIds)
    .default('general')
    .describe(
      parameterDescription({
        description: '子 Agent 类型：explore 只读探索、edit 代码编辑、verify 验证、browser 浏览器、general 通用。',
      })
    ),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(12_000)
    .describe(
      parameterDescription({
        description: '交给子 Agent 的完整任务说明，应自洽且可独立执行。',
      })
    ),
  description: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .optional()
    .describe(
      parameterDescription({
        description: '短标题，用于 UI 线程面板展示。',
      })
    ),
})

type DispatchAgentInput = z.infer<typeof dispatchAgentSchema>

export { type DispatchAgentInput, dispatchAgentSchema, type SubAgentTypeId }
