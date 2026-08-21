import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'

import { OfficeTools } from './main/tools/Office.tool'
import { OfficeModId, OfficeModVersion } from './identity'

export { OfficeModId, OfficeModVersion } from './identity'

const OfficeToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'office',
  label: 'Office',
  description: '创建、转换和编辑文档、表格、演示与 PDF。',
  toolOs: { domain: 'office', defaultState: 'loadable' },
})

const OfficeAgentModManifest = Object.freeze({
  id: OfficeModId,
  version: OfficeModVersion,
  publisher: 'VelarOS',
  displayName: 'Office',
  description: 'Office 文档工具与内嵌预览能力。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  requiredAxes: ['tools', 'toolCategories'],
  contributes: {
    toolCategories: [
      {
        id: OfficeToolCategory.id,
        label: OfficeToolCategory.label,
        description: OfficeToolCategory.description,
        order: 85,
      },
    ],
    tools: Object.keys(OfficeTools).map((name) => ({
      name,
      categoryId: OfficeToolCategory.id,
      availableInSpaces: ['system'],
    })),
  },
})

export function createOfficeBundledModDefinition() {
  return Object.freeze({
    id: OfficeModId,
    specifier: `bundled:${OfficeModId}`,
    defaultEnabled: true,
    permissions: OfficeAgentModManifest.permissions,
    manifest: OfficeAgentModManifest,
    bindings: Object.freeze({
      tools: OfficeTools,
      toolCategories: Object.freeze({ [OfficeToolCategory.id]: OfficeToolCategory }),
    }),
  })
}

export { OfficeAgentModManifest, OfficeToolCategory, OfficeTools }
