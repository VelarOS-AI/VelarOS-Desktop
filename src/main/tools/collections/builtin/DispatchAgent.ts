import { z } from 'zod'

import {
  SubAgentBlockedToolCategories,
  type SubAgentTypeId,
  SubAgentTypeIds,
} from '@velaros/core/constants/subAgent'
import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import type { ToolCategoryId } from '@velaros/core/types'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'

const SubAgentBlockedToolCategorySet = new Set<ToolCategoryId>(SubAgentBlockedToolCategories)
const SubAgentAssignableToolCategoryIds = Object.keys(ToolCategoryDefinitions)
  .filter((categoryId) => !SubAgentBlockedToolCategorySet.has(categoryId as ToolCategoryId))
  .sort() as [ToolCategoryId, ...ToolCategoryId[]]

const subAgentToolCategorySchema = z.enum(
  SubAgentAssignableToolCategoryIds
)

const dispatchAgentSchema = z.object({
  agent_name: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Za-z][A-Za-z -]*$/)
    .describe(
      parameterDescription({
        description:
          '子 Agent 的英文代号名，必须由模型在派发时填写，用于 UI 展示；不要使用数字，例如 Atlas、Forge、Scout、Beacon。',
      })
    ),
  subagent_type: z
    .enum(SubAgentTypeIds)
    .default('general')
    .describe(
      parameterDescription({
        description: '子 Agent 类型：explore 只读探索、edit 代码编辑、verify 验证、browser 浏览器、general 通用。',
      })
    ),
  tool_scope: z
    .enum(['type_default', 'inherit', 'custom'])
    .default('type_default')
    .describe(
      parameterDescription({
        description:
          '子 Agent 工具授权模式：type_default 使用子 Agent 类型默认能力；inherit 继承父 Agent 当前已启用能力；custom 使用 tool_categories 指定能力。',
      })
    ),
  tool_categories: z
    .array(subAgentToolCategorySchema)
    .max(8)
    .default([])
    .describe(
      parameterDescription({
        description:
          'tool_scope=custom 时指定子 Agent 可用的工具分类。为方便查询和申请，系统会始终保留 general 分类。',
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
}).superRefine((value, issueCtx) => {
  if (value.tool_scope !== 'custom' || !value.tool_categories.isEmpty) {
    return
  }

  issueCtx.addIssue({
    code: 'custom',
    message: 'tool_scope=custom 时至少需要指定一个 tool_categories。',
    path: ['tool_categories'],
  })
})

type DispatchAgentInput = z.infer<typeof dispatchAgentSchema>

export { type DispatchAgentInput, dispatchAgentSchema, type SubAgentTypeId }
