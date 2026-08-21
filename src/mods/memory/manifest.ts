import { createSkillDefinition } from '@velaros-ai/agent'
import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'
import { memoryTools } from '@velaros-ai/memory'
import { knowledgeTools } from '@velaros-ai/memory/knowledge'

import { MemoryModId, MemoryModVersion } from './identity'

export { MemoryModId, MemoryModVersion } from './identity'

const MemoryToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'memory',
  label: 'Memory',
  description: '保存、召回、核对和治理跨会话的长期记忆。',
  toolOs: { domain: 'memory', defaultState: 'loadable' },
})

const KnowledgeToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'knowledge',
  label: 'Knowledge',
  description: '同步并检索项目文档、代码片段与派生知识索引。',
  toolOs: { domain: 'memory', defaultState: 'loadable' },
})

const MemoryTools = Object.freeze({
  ...memoryTools,
  ...knowledgeTools,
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
  'knowledge-retrieval': createSkillDefinition({
    id: 'knowledge-retrieval',
    label: '项目知识检索',
    description: '同步并检索项目知识索引，保留文件与代码来源证据。',
    provider: { id: MemoryModId, kind: 'plugin' },
    roleIds: [],
    capabilityScopes: MemoryCapabilityScopes,
    allowedTools: ['knowledge:diagnostics', 'knowledge:sync', 'knowledge:search'],
    markdown: `# 项目知识检索

- 优先用 \`knowledge:search\` 检索项目材料，并把命中的路径、片段和来源作为结论证据。
- 检索为空且结果提示索引尚未建立时，确认工作区根后调用一次 \`knowledge:sync\`，再检索一次。
- 不要把“没有命中”直接解释成“项目中不存在”；必要时检查 \`knowledge:diagnostics\` 的索引状态。
- 只有用户明确要求或索引确实需要维护时才强制同步，避免无意义地重复构建索引。`,
  }),
})

const readOnlyToolNames = new Set([
  'memory:search',
  'memory:get',
  'knowledge:diagnostics',
  'knowledge:search',
])

const MemoryAgentModManifest = Object.freeze({
  id: MemoryModId,
  version: MemoryModVersion,
  publisher: 'VelarOS',
  displayName: '记忆',
  description: '为 Agent 提供长期记忆、项目知识检索与用户可控的记忆治理。',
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
      {
        id: KnowledgeToolCategory.id,
        label: KnowledgeToolCategory.label,
        description: KnowledgeToolCategory.description,
        order: 60,
      },
    ],
    tools: Object.keys(MemoryTools).map((name) => ({
      name,
      categoryId: name.startsWith('knowledge:') ? 'knowledge' : 'memory',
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
      {
        id: 'knowledge-retrieval',
        name: '项目知识检索',
        description: '同步并检索项目知识索引，保留文件与代码来源证据。',
        skillKind: 'capability',
        spaces: [...MemoryCapabilityScopes],
        priority: 85,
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
        knowledge: KnowledgeToolCategory,
      }),
      skills: MemorySkills,
    }),
  })
}

export {
  KnowledgeToolCategory,
  MemoryAgentModManifest,
  MemorySkills,
  MemoryToolCategory,
  MemoryTools,
}
