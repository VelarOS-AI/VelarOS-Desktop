import { AppError } from '@velaros/core/error'

import { defineVelaTool } from '../../ToolTypes'

import type { DispatchAgentInput } from './DispatchAgent'
import { dispatchAgentSchema } from './DispatchAgent'

const dispatchAgent = defineVelaTool<DispatchAgentInput>({
  name: 'dispatch_agent',
  role: 'control',
  category: 'general',
  summary: '并行派发独立子 Agent 执行子任务，完成后返回摘要。',
  suitable: [
    '需要并行探索多个目录、文件或方案时。',
    '子任务边界清晰、可独立完成后汇总。',
    '主对话上下文不应被大量中间步骤污染时。',
  ],
  forbidden: [
    '不要用子 Agent 执行一步就能完成的 trivial 操作。',
    '不要派发依赖彼此实时同步的中间状态的串行任务。',
    '子 Agent 不能再派发子 Agent。',
  ],
  usage: [
    '同一轮可多次调用 dispatch_agent 实现并行；系统会自动限制并发数。',
    'explore/review/ci 默认只读；edit/experiment 可写；verify 跑测试；shell 专注命令；browser 浏览器任务。',
    '证据搜集、审计、搜索、目录扫描这类长尾任务默认使用 mode=async 后台运行，随后用 read_background_job_output/wait_background_jobs 读取结果；sync 只用于结果会立即阻塞父 Agent 下一步决策的短任务。',
    'thread_id 续跑已有 worker；mode=async 后台运行；interrupt 配合 thread_id 中断运行中 worker。',
    'agent_name 必须是英文代号名，不要带数字，例如 Atlas、Forge、Scout、Beacon。',
    'tool_scope 可用 type_default、inherit 或 custom；custom 时填写 tool_categories。',
    'prompt 必须自洽：写清目标、已知事实、范围边界、成功标准和输出长度；不要把理解外包给子 Agent，主 Agent 负责综合与收口。description 用于 UI 展示。',
  ],
  examples: [
    {
      agent_name: 'Scout',
      subagent_type: 'explore',
      tool_scope: 'type_default',
      description: 'Scan auth module',
      prompt: 'Read src/auth and summarize login flow, key files, and risks.',
    },
  ],
  notes: [
    '子 Agent 在独立上下文中运行；回传为 summary 文本 + 结构化 `<subagent-result>` 块（含 thread_id、status、artifacts）。',
    '失败或 wind_down 时同样返回结构化结果；主 Agent 可用 thread_id 续跑或自行接手。',
  ],
  schema: dispatchAgentSchema,
  permissions: [],
  isAvailable: (ctx) => !!ctx.dispatchSubAgent,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    if (!ctx.dispatchSubAgent) {
      throw new AppError('VALIDATION', '子 Agent 派发当前不可用。')
    }

    return ctx.dispatchSubAgent({
      agentName: input.agent_name,
      subagentType: input.subagent_type,
      toolScope: input.tool_scope,
      toolCategories: input.tool_categories,
      prompt: input.prompt,
      description: input.description,
      threadId: input.thread_id,
      mode: input.mode,
      readonly: input.readonly,
      model: input.model,
      routeCategory: input.route_category,
      attachments: input.attachments,
      interrupt: input.interrupt,
    })
  },
})

const dispatchAgentTools = {
  dispatch_agent: dispatchAgent,
}

export { dispatchAgentTools }
