import { z } from 'zod'

import {
  SubAgentBlockedToolCategories,
  type SubAgentTypeId,
} from '@velaros/core/constants/subAgent'
import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'
import type { TeamModelRouteCategory, ToolCategoryId } from '@velaros/core/types'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'

const dispatchAgentContextRefSchema = z.object({
  artifact_id: z.string().trim().min(1).max(160).describe(
    parameterDescription({
      description: '显式授权给目标 worker 的 artifact id。不要传原始 transcript。',
    })
  ),
  kind: z.string().trim().min(1).max(80).describe(
    parameterDescription({
      description: 'artifact 类型，例如 file、summary、diff、trace-ref。',
    })
  ),
  label: z.string().trim().min(1).max(240).describe(
    parameterDescription({
      description: 'artifact 的短标签，用于目标 worker 理解上下文引用。',
    })
  ),
  ref: z.string().trim().min(1).max(1_024).describe(
    parameterDescription({
      description: '内容寻址或宿主可解析的引用。禁止直接塞入大段历史。',
    })
  ),
})

const dispatchAgentTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('project').describe(
      parameterDescription({
        description:
          '项目工作区。省略 workspace_id 时使用当前 project 空间；传 workspace_id 时创建跨项目代理。',
      })
    ),
    workspace_id: z.string().trim().min(1).max(160).optional().describe(
      parameterDescription({
        description: '目标项目代理 id，来自 Workspace proxies 列表，例如 project-2。',
      })
    ),
    deadline_ms: z.number().int().min(100).max(10 * 60_000).default(30_000).describe(
      parameterDescription({
        description: '跨项目代理提交/确认 deadline，单位毫秒；目标任务完成后通过代理 lane 通知。',
      })
    ),
    idempotency_key: z.string().trim().min(1).max(240).optional().describe(
      parameterDescription({
        description: '可选幂等键；重试同一跨项目派发时复用，防止重复投递。',
      })
    ),
    context_refs: z.array(dispatchAgentContextRefSchema).max(20).default([]).describe(
      parameterDescription({
        description: '显式授权给目标项目代理的 artifact 引用；不要传原始对话历史。',
      })
    ),
  }),
  z.object({
    kind: z.literal('browser').describe(
      parameterDescription({
        description:
          '浏览器工作区。省略 workspace_id 时使用当前 browser 空间；传 workspace_id 时创建后台浏览器代理。',
      })
    ),
    workspace_id: z.string().trim().min(1).max(160).optional().describe(
      parameterDescription({
        description: '目标浏览器代理 id，来自 Workspace proxies 列表，例如 browser-1。',
      })
    ),
    deadline_ms: z.number().int().min(100).max(10 * 60_000).default(30_000).describe(
      parameterDescription({
        description: '后台浏览器代理提交/确认 deadline，单位毫秒；目标任务完成后通过代理 lane 通知。',
      })
    ),
    idempotency_key: z.string().trim().min(1).max(240).optional().describe(
      parameterDescription({
        description: '可选幂等键；重试同一浏览器代理派发时复用，防止重复投递。',
      })
    ),
    context_refs: z.array(dispatchAgentContextRefSchema).max(20).default([]).describe(
      parameterDescription({
        description: '显式授权给目标浏览器代理的 artifact 引用；不要传原始对话历史。',
      })
    ),
  }),
  z.object({
    kind: z.literal('system').describe(
      parameterDescription({
        description: '系统工作区。使用当前 system 空间，不切换项目或浏览器主线程。',
      })
    ),
  }),
])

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
  target: dispatchAgentTargetSchema
    .optional()
    .describe(
      parameterDescription({
        description:
          '派发目标。省略时运行时使用当前空间（project/browser/system）；传 workspace_id 时走对应工作区后台代理 lane。',
      })
    ),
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
    .string()
    .trim()
    .min(1)
    .max(64)
    .default('general')
    .describe(
      parameterDescription({
        description:
          '子 Agent 类型。内置：explore 只读探索、edit 代码编辑、verify 验证、browser 浏览器、general 通用、shell 命令执行、review 只读审查、ci CI 诊断、experiment 隔离试验、office 办公产物、recipe 浏览器流程配方、memory 记忆管理。也可以填系统提示词中列出的已安装自定义 agent id；仅当任务明确匹配其描述时才使用自定义 agent。',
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
          'sync（默认）阻塞直到子 Agent 完成、直接内联返回结果，主链路需要该结果继续时用；async 后台 fire-and-forget，立即返回可等待 job，父 Agent 继续非重叠工作，之后用 wait_background_jobs 收束。',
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
