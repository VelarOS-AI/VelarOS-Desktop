import { z } from 'zod'

import {
  SubAgentBlockedToolCategories,
  type SubAgentTypeId,
  SubAgentTypeIds,
} from '@velaros/core/constants/subAgent'
import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import type { TeamModelRouteCategory, ToolCategoryId } from '@velaros/core/types'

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

const teamModelRouteCategorySchema = z.enum([
  'classifier',
  'planner',
  'scout',
  'browser',
  'writer',
  'verifier',
  'synthesizer',
] satisfies [TeamModelRouteCategory, ...TeamModelRouteCategory[]])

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
        description:
          '子 Agent 类型：explore 只读探索、edit 代码编辑、verify 验证、browser 浏览器、general 通用、shell 命令执行、review 只读审查、ci CI 诊断、experiment 隔离试验、office 办公产物、recipe 浏览器流程配方、memory 记忆管理。',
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
  thread_id: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      parameterDescription({
        description: '可选：复用已有子 Agent 线程 id 以续跑、查询状态或中断。',
      })
    ),
  mode: z
    .enum(['sync', 'async'])
    .default('sync')
    .describe(
      parameterDescription({
        description:
          'sync 等待子 Agent 完成；async 立即返回 running 状态。证据搜集、审计、搜索、目录扫描等长尾任务默认选 async，sync 只用于短任务且结果会立即阻塞父 Agent 下一步决策。',
      })
    ),
  readonly: z
    .boolean()
    .optional()
    .describe(
      parameterDescription({
        description: '为 true 时强制只读子 Agent，禁止工作区写入。',
      })
    ),
  model: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .optional()
    .describe(
      parameterDescription({
        description: '可选：覆盖子 Agent 使用的模型 id。',
      })
    ),
  route_category: teamModelRouteCategorySchema.optional().describe(
    parameterDescription({
      description: '可选：覆盖团队模型路由分类（如 scout、writer、verifier）。',
    })
  ),
  attachments: z
    .array(z.string().trim().min(1).max(4096))
    .max(20)
    .optional()
    .describe(
      parameterDescription({
        description: '可选：附加到子 Agent 指令的上下文片段（最多 20 条）。',
      })
    ),
  interrupt: z
    .boolean()
    .default(false)
    .describe(
      parameterDescription({
        description: '配合 thread_id：为 true 时中断该线程上正在运行的子 Agent。',
      })
    ),
}).superRefine((value, issueCtx) => {
  if (value.tool_scope !== 'custom' || !value.tool_categories.isEmpty) return

  issueCtx.addIssue({
    code: 'custom',
    message: 'tool_scope=custom 时至少需要指定一个 tool_categories。',
    path: ['tool_categories'],
  })
})

type DispatchAgentInput = z.infer<typeof dispatchAgentSchema>

export { type DispatchAgentInput, dispatchAgentSchema, type SubAgentTypeId }
