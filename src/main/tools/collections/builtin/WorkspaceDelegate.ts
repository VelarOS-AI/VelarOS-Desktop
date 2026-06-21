import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'

const workspaceDelegateContextRefSchema = z.object({
  artifact_id: z.string().trim().min(1).max(160).describe(
    parameterDescription({
      description: '显式授权给目标 workspace 的 artifact id。不要传原始 transcript。',
    })
  ),
  kind: z.string().trim().min(1).max(80).describe(
    parameterDescription({
      description: 'artifact 类型，例如 file、summary、diff、trace-ref。',
    })
  ),
  label: z.string().trim().min(1).max(240).describe(
    parameterDescription({
      description: 'artifact 的短标签，用于目标 workspace 理解上下文引用。',
    })
  ),
  ref: z.string().trim().min(1).max(1_024).describe(
    parameterDescription({
      description: '内容寻址或宿主可解析的引用。禁止直接塞入大段历史。',
    })
  ),
})

const workspaceDelegateSchema = z.object({
  verb: z.enum(['delegate', 'query', 'notify']).default('delegate').describe(
    parameterDescription({
      description:
        '跨 workspace envelope 类型。delegate 会等待目标执行，query 是短 deadline 只读查询，notify 只投递通知不阻塞等待。',
    })
  ),
  target_instance_id: z.string().trim().min(1).max(160).describe(
    parameterDescription({
      description: '目标 WorkspaceInstance 的 instanceId。不能用 workspace 类型代替实例 id。',
    })
  ),
  prompt: z.string().trim().min(1).max(12_000).describe(
    parameterDescription({
      description:
        '交给目标 workspace 的自洽只读任务说明。只包含必要要求，不包含发起方原始 transcript。',
    })
  ),
  readonly: z.boolean().default(true).describe(
    parameterDescription({
      description:
        'readonly=true（默认）为只读委托；readonly=false 为写委托，仅对有 root 的 project 目标实例生效，并在目标 root 的 workspace-mutate 写锁下串行执行。',
    })
  ),
  priority: z.enum(['interrupt', 'high', 'normal', 'background']).default('normal').describe(
    parameterDescription({
      description: '目标 mailbox 的优先级；notify 通常使用 background，紧急只读查询可使用 high。',
    })
  ),
  deadline_ms: z.number().int().min(100).max(10 * 60_000).describe(
    parameterDescription({
      description: '本次等待的 deadline，单位毫秒。所有跨 workspace 等待都必须有 deadline。',
    })
  ),
  idempotency_key: z.string().trim().min(1).max(240).describe(
    parameterDescription({
      description: '本次委托的幂等键；重试同一请求时复用，防止重复投递。',
    })
  ),
  context_refs: z.array(workspaceDelegateContextRefSchema).max(20).default([]).describe(
    parameterDescription({
      description: '显式授权给目标 workspace 的 artifact 引用；不要传原始对话历史。',
    })
  ),
})

type WorkspaceDelegateInput = z.infer<typeof workspaceDelegateSchema>

export {
  type WorkspaceDelegateInput,
  workspaceDelegateSchema,
}
