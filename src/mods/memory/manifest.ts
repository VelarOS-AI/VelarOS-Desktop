import { createSkillDefinition } from '@velaros-ai/agent'
import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'
import { memoryTools } from '@velaros-ai/memory'

import { MemoryModId, MemoryModVersion } from './identity'

export { MemoryModId, MemoryModVersion } from './identity'

const MemoryToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'memory',
  label: 'Memory',
  description: '保存、召回、核对和治理跨会话的长期记忆。',
  toolOs: { domain: 'memory', defaultState: 'loadable' },
})

const MemoryTools = Object.freeze({
  ...memoryTools,
})

const MemoryCapabilityScopes = ['system', 'project', 'browser'] as const

const MemorySkills = Object.freeze({
  'memory-continuity': createSkillDefinition({
    id: 'memory-continuity',
    label: '长期记忆与连续工作',
    description: '在跨会话工作中安全保存、召回、核对和归档长期记忆。',
    provider: { id: MemoryModId, kind: 'plugin' },
    roleIds: [],
    capabilityScopes: MemoryCapabilityScopes,
    allowedTools: ['memory:save', 'memory:search', 'memory:get', 'memory:archive'],
    markdown: `# 长期记忆与连续工作

记忆是可核对的长期上下文，不是当前回答的替代品。

- 需要延续用户偏好、长期目标或明确决定时，使用 \`memory:save\`；不要保存口令、令牌或其它秘密。
- 回答依赖历史事实时，先用 \`memory:search\` 找候选；需要原文和来源时，再对候选调用 \`memory:get\`。
- 只保存用户明确表达或有证据支撑的内容，区分事实、偏好、目标和待办，不把推测写成事实。
- 用户要求遗忘或一条记忆已经失效时，使用 \`memory:archive\`，并说明实际执行结果。
- 当前会话已经给出的完整上下文优先；不要为了重复读取已知内容而机械调用记忆工具。`,
  }),
})

const readOnlyToolNames = new Set(['memory:search', 'memory:get'])

const MemoryAgentModManifest = Object.freeze({
  id: MemoryModId,
  version: MemoryModVersion,
  publisher: 'VelarOS',
  displayName: '记忆',
  description: '为 Agent 提供跨会话长期记忆与用户可控的记忆治理。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['memory:read', 'memory:write'],
  requiredAxes: ['tools', 'toolCategories', 'skills'],
  contributes: {
    toolCategories: [
      {
        id: MemoryToolCategory.id,
        label: MemoryToolCategory.label,
        description: MemoryToolCategory.description,
        order: 50,
      },
    ],
    tools: Object.keys(MemoryTools).map((name) => ({
      name,
      categoryId: 'memory',
      readOnly: readOnlyToolNames.has(name),
      availableInSpaces: [...MemoryCapabilityScopes],
    })),
    skills: [
      {
        id: 'memory-continuity',
        name: '长期记忆与连续工作',
        description: '在跨会话工作中安全保存、召回、核对和归档长期记忆。',
        skillKind: 'capability',
        spaces: [...MemoryCapabilityScopes],
        priority: 90,
      },
    ],
  },
})

export function createMemoryBundledModDefinition() {
  return Object.freeze({
    id: MemoryModId,
    specifier: `bundled:${MemoryModId}`,
    defaultEnabled: true as const,
    permissions: MemoryAgentModManifest.permissions,
    manifest: MemoryAgentModManifest,
    bindings: Object.freeze({
      tools: MemoryTools,
      toolCategories: Object.freeze({
        memory: MemoryToolCategory,
      }),
      skills: MemorySkills,
    }),
  })
}

export { MemoryAgentModManifest, MemorySkills, MemoryToolCategory, MemoryTools }
