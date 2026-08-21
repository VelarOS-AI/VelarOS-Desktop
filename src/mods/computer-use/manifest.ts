import type { ToolCategoryDefinition } from '@velaros-ai/agent/protocol'

import { ComputerUseTools } from './main/tools/ComputerUse.tool'
import { ComputerUseModId, ComputerUseModVersion } from './identity'

export { ComputerUseModId, ComputerUseModVersion } from './identity'

const ComputerUseToolCategory = Object.freeze<ToolCategoryDefinition>({
  id: 'computer-control',
  label: 'Computer Use',
  description: '观察桌面并控制原生鼠标、键盘输入。',
  toolOs: { domain: 'computer', defaultState: 'loadable' },
})

const ComputerUseAgentModManifest = Object.freeze({
  id: ComputerUseModId,
  version: ComputerUseModVersion,
  publisher: 'VelarOS',
  displayName: 'Computer Use',
  description: '按需启用的桌面观察与原生输入控制能力。',
  manifestSchemaVersion: 1,
  engines: { velaros: '*', agent: '*' },
  trust: 'bundled-official',
  permissions: ['process:exec', 'screen:capture', 'input:control'],
  requiredAxes: ['tools', 'toolCategories'],
  contributes: {
    toolCategories: [
      {
        id: ComputerUseToolCategory.id,
        label: ComputerUseToolCategory.label,
        description: ComputerUseToolCategory.description,
        order: 90,
      },
    ],
    tools: Object.keys(ComputerUseTools).map((name) => ({
      name,
      categoryId: ComputerUseToolCategory.id,
      availableInSpaces: ['system'],
    })),
  },
})

export function createComputerUseBundledModDefinition() {
  return Object.freeze({
    id: ComputerUseModId,
    specifier: `bundled:${ComputerUseModId}`,
    defaultEnabled: true,
    permissions: ComputerUseAgentModManifest.permissions,
    manifest: ComputerUseAgentModManifest,
    bindings: Object.freeze({
      tools: ComputerUseTools,
      toolCategories: Object.freeze({
        [ComputerUseToolCategory.id]: ComputerUseToolCategory,
      }),
    }),
  })
}

export { ComputerUseAgentModManifest, ComputerUseToolCategory, ComputerUseTools }
