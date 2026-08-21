import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'

import {
  ScheduledTasksSkillBinding,
  ScheduledTasksSkillId,
} from './main/skills/ScheduledTasks.skill'
import {
  scheduledTaskManagementTools,
  scheduledTaskProposalTools,
} from './main/tools/ScheduledTask.tool'
import { ScheduledTasksModId, ScheduledTasksModVersion } from './identity'

export { ScheduledTasksModId, ScheduledTasksModVersion } from './identity'

const ScheduledTasksToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'scheduling',
  label: 'Scheduled tasks',
  description: '创建、查看、修改和触发由 Agent 执行的定时任务。',
  toolOs: { domain: 'automation', defaultState: 'loadable' },
})

const ScheduledTasksTools = Object.freeze({
  ...scheduledTaskProposalTools,
  ...scheduledTaskManagementTools,
})

const ScheduledTasksAgentModManifest = Object.freeze({
  id: ScheduledTasksModId,
  version: ScheduledTasksModVersion,
  publisher: 'VelarOS Labs',
  displayName: '定时任务',
  description: '可选的 Agent 定时执行工作台；正式 Desktop 发行默认不携带。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['agent:execute'],
  requiredAxes: ['tools', 'toolCategories', 'skills'],
  contributes: {
    toolCategories: [
      {
        id: ScheduledTasksToolCategory.id,
        label: ScheduledTasksToolCategory.label,
        description: ScheduledTasksToolCategory.description,
        order: 80,
      },
    ],
    tools: Object.keys(ScheduledTasksTools).map((name) => ({
      name,
      categoryId: ScheduledTasksToolCategory.id,
      availableInSpaces: ['system', 'project', 'browser'],
    })),
    skills: [
      {
        id: ScheduledTasksSkillId,
        name: '定时任务自动化',
        description: '创建、复核和管理可无人值守执行的周期任务。',
        skillKind: 'capability',
        spaces: ['system', 'project', 'browser'],
        priority: 70,
      },
    ],
  },
})

export function createScheduledTasksBundledModDefinition() {
  return Object.freeze({
    id: ScheduledTasksModId,
    specifier: `bundled:${ScheduledTasksModId}`,
    // 本仓只保留官方 Mod 源码；开发者显式启用后才运行，正式发行清单默认不打包。
    defaultEnabled: false,
    permissions: ScheduledTasksAgentModManifest.permissions,
    manifest: ScheduledTasksAgentModManifest,
    bindings: Object.freeze({
      tools: ScheduledTasksTools,
      toolCategories: Object.freeze({ scheduling: ScheduledTasksToolCategory }),
      skills: Object.freeze({ [ScheduledTasksSkillId]: ScheduledTasksSkillBinding }),
    }),
  })
}

export {
  ScheduledTasksAgentModManifest,
  ScheduledTasksSkillId,
  ScheduledTasksToolCategory,
  ScheduledTasksTools,
}
