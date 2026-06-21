import { AppError } from '@velaros/core/error'

import { defineVelaTool } from '../../ToolTypes'

import { type WorkspaceDelegateInput, workspaceDelegateSchema } from './WorkspaceDelegate'

const workspaceDelegate = defineVelaTool<WorkspaceDelegateInput>({
  name: 'workspace_delegate',
  role: 'control',
  category: 'general',
  summary:
    '跨 workspace 投递 delegate/query/notify；默认 readonly=true，readonly=false 只写有 root 的 project。',
  suitable: [
    '跨 workspace 查询、通知，或让已注册 project instance 执行受控写入。',
  ],
  forbidden: [
    '不要把父会话 transcript/debug 塞进 prompt/context_refs。',
    '子 Agent 不可调用。',
  ],
  usage: [
    'target_instance_id、readonly、deadline_ms、idempotency_key 必填。',
    'verb=delegate/query/notify；query 用短 deadline，notify 只投递并返回 accepted。',
    'prompt 必须自洽；跨 workspace 通讯单位是 envelope/context_refs，不是 transcript。',
  ],
  examples: [
    {
      target_instance_id: 'project-b',
      prompt: 'Read package.json and summarize available test scripts.',
      readonly: true,
      deadline_ms: 30_000,
      idempotency_key: 'project-b-package-scripts',
      context_refs: [],
    },
  ],
  notes: [
    'control 工具，不进子 Agent 白名单；lane transcript/debug 仍复用 chat-session。',
    'readonly=false 走目标 root 的 workspace-mutate 串行锁；冲突随子 Agent 失败返回。',
  ],
  schema: workspaceDelegateSchema,
  permissions: [],
  isAvailable: (ctx) => !!ctx.workspaceCrew?.isPrincipal(),
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.workspaceCrew?.isPrincipal()) {
      throw new AppError(
        'VALIDATION',
        'workspace_delegate 只对 Crew Runtime principal/main agent 可用。'
      )
    }

    const request = {
      targetInstanceId: input.target_instance_id,
      verb: input.verb ?? 'delegate',
      prompt: input.prompt,
      readonly: input.readonly,
      priority: input.priority ?? 'normal',
      deadlineMs: input.deadline_ms,
      idempotencyKey: input.idempotency_key,
      contextRefs: input.context_refs.map((ref) => ({
        artifactId: ref.artifact_id,
        kind: ref.kind,
        label: ref.label,
        ref: ref.ref,
      })),
    } as const

    if (ctx.workspaceCrew.submit) return ctx.workspaceCrew.submit(request)
    if (request.verb !== 'delegate') {
      throw new AppError('VALIDATION', '当前 Crew Runtime 上下文不支持 query/notify。')
    }
    return ctx.workspaceCrew.delegate({
      ...request,
      verb: 'delegate',
    })
  },
})

const workspaceDelegateTools = {
  workspace_delegate: workspaceDelegate,
}

export { workspaceDelegateTools }
