import { ReflectToolCallToolName } from '@velaros-ai/agent-runtime'
import { AppError } from '@velaros-ai/core/error'

import { defineVelaTool } from '../../ToolTypes'

import type { ReflectToolCallInput } from './TimedToolCall'
import { reflectToolCallSchema } from './TimedToolCall'

const reflectToolCall = defineVelaTool<ReflectToolCallInput>({
  name: ReflectToolCallToolName,
  role: 'execute',
  category: 'general',
  summary: '一次性反射调用一个已授权但当前隐藏(loadable)的工具，不占用 tool_replace 常驻槽。',
  suitable: [
    '只需要偶发调用一次某个 loadable 工具，不值得 tool_replace 换入常驻。',
    '已确切知道目标工具的 inputSchema（常用工具或本会话已见过），能按其 schema 构造参数。',
  ],
  forbidden: [
    '不要用它绕过权限、确认流或插件开启流程。',
    '不要反射控制工具、未知工具，或未读 schema 就凭工具名猜字段。',
    '需要连续多次使用某工具时改用 tool_replace 换入，让下一轮暴露真实 schema。',
  ],
  usage: [
    '传 toolName、args、timeoutMs、reason；args 必须按目标工具 schema 构造，不能复用相似工具字段。',
    '先 tool_map 查目标状态(应为 loadable + reflectEligible)；不确定 schema 时用 tool_replace 换入、下一轮按真实 schema 调用，不要猜字段。',
  ],
  examples: [
    {
      toolName: 'ws_read',
      args: { path: 'package.json', maxChars: 20_000 },
      timeoutMs: 10_000,
      reason: '只需要一次读取，不值得 page-in 常驻',
    },
  ],
  notes: [
    '目标工具仍走同一个 ToolExecutor/ExecutionPolicy/权限/确认流/审计；UI 显示嵌套的真实目标调用。',
    '反射调用不改变后续 AI SDK tools；需要常驻请用 tool_replace。',
  ],
  schema: reflectToolCallSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async () => {
    throw new AppError(
      'VALIDATION',
      `${ReflectToolCallToolName} is handled by ToolExecutor and cannot run as a normal tool.`
    )
  },
})

const timedToolCallTools = {
  [ReflectToolCallToolName]: reflectToolCall,
}

export { timedToolCallTools }
