
import { AppError } from '@shared/error'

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
    'explore 用于只读搜索/分析；edit 用于代码修改；verify 用于测试/校验。',
    'agent_name 必须是英文代号名，不要带数字，例如 Atlas、Forge、Scout、Beacon。',
    'tool_scope 可用 type_default、inherit 或 custom；custom 时填写 tool_categories。',
    'prompt 必须自洽；description 用于 UI 展示。',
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
    '子 Agent 在独立上下文中运行，只把最终摘要返回给主 Agent。',
    '失败时会返回错误摘要，主 Agent 应调整策略或自行接手。',
  ],
  schema: dispatchAgentSchema,
  permissions: [],
  isAvailable: (ctx) => ctx.agentExperienceMode === 'team',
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
    })
  },
})

const dispatchAgentTools = {
  dispatch_agent: dispatchAgent,
}

export { dispatchAgentTools }
