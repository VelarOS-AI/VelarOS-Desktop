import type { ToolSurfaceProfileDefinition, ToolSurfaceProfileId } from '../types'

import {
  isToolSurfaceProfileId,
  resolveToolSurfaceProfileId,
  ToolSurfaceProfileIdValues,
} from './typedFieldAsserts'

const ToolSurfaceProfileIds = ToolSurfaceProfileIdValues

const DefaultToolSurfaceProfileId: ToolSurfaceProfileId = 'guided'

const ToolSurfaceProfileDefinitions: Record<ToolSurfaceProfileId, ToolSurfaceProfileDefinition> = {
  preset: {
    id: 'preset',
    label: 'Simple',
    description: 'Show common actions and a few parameters for simple or cost-sensitive runs.',
  },
  guided: {
    id: 'guided',
    label: 'Standard',
    description: 'Show clear structured parameters with risky advanced entrances hidden.',
  },
  direct: {
    id: 'direct',
    label: 'Full',
    description: 'Show complete tool parameters for capable models and engineering work.',
  },
  expert: {
    id: 'expert',
    label: 'Advanced',
    description: 'Open advanced entrances such as XML, scripts, batch fields, and raw handles.',
  },
}

const ToolSurfaceFallbackChains: Record<ToolSurfaceProfileId, readonly ToolSurfaceProfileId[]> = {
  preset: ['preset', 'guided', 'direct'],
  guided: ['guided', 'preset', 'direct'],
  direct: ['direct'],
  expert: ['expert', 'direct'],
}

function getToolSurfaceFallbackChain(profile: ToolSurfaceProfileId): readonly ToolSurfaceProfileId[] {
  return ToolSurfaceFallbackChains[profile] ?? ToolSurfaceFallbackChains[DefaultToolSurfaceProfileId]
}

export {
  DefaultToolSurfaceProfileId,
  getToolSurfaceFallbackChain,
  ToolSurfaceFallbackChains,
  ToolSurfaceProfileDefinitions,
  ToolSurfaceProfileIds,
}

export {
  assertToolSurfaceProfileId,
  isToolSurfaceProfileId,
  resolveToolSurfaceProfileId,
} from './typedFieldAsserts'
