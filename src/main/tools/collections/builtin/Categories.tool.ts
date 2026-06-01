import { defineVelaTool } from '../../ToolTypes'

import type { ToolSpaceInput } from './Categories'
import { runToolSpace, toolSpaceSchema } from './Categories'

const toolSpace = defineVelaTool<ToolSpaceInput>({
  name: 'tool_space',
  role: 'control',
  category: 'general',
  summary:
    'ContextOS 工具空间系统调用：find/page/read/replace 统一管理工具页查找、分页、读取和驻留替换。',
  suitable: [
    '需要寻找非常用工具，但不想把完整 schema 放进上下文。',
    '需要分页读取工具页表，或读取某个工具页的用途、风险和下一步操作。',
    '需要把工具页换入固定工具空间，让下一轮 AI SDK tools 真实暴露目标工具 schema。',
  ],
  forbidden: [
    '不要用它执行目标工具；执行应在下一轮通过 AI SDK 暴露出的真实工具完成，或用 tool_reflect 一次性调用。',
    '不要把未授权工具页的说明当作正式参数；只有 read 对 reflect-eligible 工具返回的 inputSchema 才是权威结构。',
    '不要尝试静默开启插件或连接器；插件页只返回用户动作需求。',
  ],
  protocol: [
    'find：按意图检索工具页摘要。',
    'page：按类型、状态、分类分页读取工具页表。',
    'read：读取指定工具页元数据。',
    'replace：page-in/page-out 工具页；page-in 后由下一轮 AI SDK tools 动态暴露真实 schema。',
  ],
  usage: ['传 op 选择 find/page/read/replace；replace 需要 reason。'],
  examples: [
    { op: 'find', query: 'workspace read', availability: 'all' },
    { op: 'page', kind: 'tool', availability: 'loadable', limit: 20 },
    { op: 'read', ids: ['tool:velaros_workspace_read'], detail: 'full' },
    {
      op: 'replace',
      pageIn: ['tool:velaros_workspace_read'],
      reason: '需要读取项目文件内容',
    },
  ],
  notes: [
    '这是系统级工具页表，不是某个集合自己的压缩格式。',
    '固定工具空间以内存预算为主；maxToolCount 只是软护栏。',
  ],
  schema: toolSpaceSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => runToolSpace(ctx, toolSpaceSchema.parse(input)),
})

const categoriesTools = {
  tool_space: toolSpace,
}

export { categoriesTools }
