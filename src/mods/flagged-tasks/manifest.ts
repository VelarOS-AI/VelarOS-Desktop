import { flagTaskTools } from './main/tools/FlagTask.tool'
import { FlaggedTasksModId, FlaggedTasksModVersion } from './identity'

export { FlaggedTasksModId, FlaggedTasksModVersion } from './identity'

const FlaggedTasksPermissions = ['agent:execute'] as const
const FlaggedTasksTools = Object.freeze({ ...flagTaskTools })

const FlaggedTasksAgentModManifest = Object.freeze({
  id: FlaggedTasksModId,
  version: FlaggedTasksModVersion,
  publisher: 'VelarOS',
  displayName: '建议任务',
  description: '收集 Agent 在当前工作边界外发现的项目问题，交由用户决定是否另行修复。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: FlaggedTasksPermissions,
  requiredAxes: ['tools'],
  contributes: {
    tools: Object.keys(FlaggedTasksTools).map((name) => ({
      name,
      categoryId: 'interaction',
      availableInSpaces: ['system', 'project', 'browser'],
    })),
  },
})

export function createFlaggedTasksBundledModDefinition() {
  return Object.freeze({
    id: FlaggedTasksModId,
    specifier: `bundled:${FlaggedTasksModId}`,
    defaultEnabled: true as const,
    permissions: FlaggedTasksPermissions,
    manifest: FlaggedTasksAgentModManifest,
    bindings: Object.freeze({ tools: FlaggedTasksTools }),
  })
}

export { FlaggedTasksAgentModManifest, FlaggedTasksPermissions, FlaggedTasksTools }
