import type { AgentSkillDefinition } from '@velaros-ai/agent'
import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'

import { createWebTools } from './main/tools/WebTools'
import { WebSearchModId, WebSearchModVersion } from './identity'

export { WebSearchModId, WebSearchModVersion } from './identity'

const WebSearchToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'web',
  label: '联网搜索',
  description: '检索网页并按来源继续读取正文。',
  toolOs: { domain: 'network', defaultState: 'resident' },
})

const WebSearchTools = Object.freeze(createWebTools())

const WebResearchSkill = Object.freeze<AgentSkillDefinition>({
  id: 'web-research',
  label: '联网检索与来源核验',
  description: '先搜索、再读取来源，并在时效性事实中保留可核验链接。',
  sourceKind: 'plugin',
  sourceId: WebSearchModId,
  roleIds: ['chat', 'operator', 'architect', 'browser', 'coder'],
  priority: 70,
  markdown: [
    '# 联网检索与来源核验',
    '',
    '- 当前事实、价格、版本、新闻、规则等可能变化的信息先用 `web:search`。',
    '- 搜索片段不足时，用结果里的 `source_id` 调 `web:read` 读取正文。',
    '- 对关键结论至少核对来源标题、网址与正文是否一致；不要把搜索摘要当成最终证据。',
    '- 直接拿到网页地址时可以跳过搜索，调用 `web:read` 并传 `url`。',
  ].join('\n'),
  enabled: true,
  userVisible: true,
  skillKind: 'capability',
  capabilityScopes: ['system', 'project', 'browser'],
})

const WebSearchAgentModManifest = Object.freeze({
  id: WebSearchModId,
  version: WebSearchModVersion,
  publisher: 'VelarOS',
  displayName: '联网搜索',
  description: '提供可配置的网页检索、来源读取和联网研究技能。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['network'],
  requiredAxes: ['tools', 'toolCategories', 'skills'],
  contributes: {
    toolCategories: [
      {
        id: WebSearchToolCategory.id,
        label: WebSearchToolCategory.label,
        description: WebSearchToolCategory.description,
        order: 20,
      },
    ],
    tools: Object.keys(WebSearchTools).map((name) => ({
      name,
      categoryId: WebSearchToolCategory.id,
      availableInSpaces: ['system', 'project', 'browser'],
      residentInSpaces: ['system', 'project', 'browser'],
    })),
    skills: [
      {
        id: WebResearchSkill.id,
        name: WebResearchSkill.label,
        description: WebResearchSkill.description,
        skillKind: 'capability',
        spaces: ['system', 'project', 'browser'],
        priority: WebResearchSkill.priority,
      },
    ],
  },
})

export function createWebSearchBundledModDefinition() {
  return Object.freeze({
    id: WebSearchModId,
    specifier: `bundled:${WebSearchModId}`,
    defaultEnabled: true,
    permissions: WebSearchAgentModManifest.permissions,
    manifest: WebSearchAgentModManifest,
    bindings: Object.freeze({
      tools: WebSearchTools,
      toolCategories: Object.freeze({ web: WebSearchToolCategory }),
      skills: Object.freeze({ [WebResearchSkill.id]: WebResearchSkill }),
    }),
  })
}

export { WebResearchSkill, WebSearchAgentModManifest, WebSearchToolCategory, WebSearchTools }
