import {
  type CapabilityPromptContributor,
  createTextPromptSegment,
  PromptSegmentPriority,
} from '@velaros-ai/agent'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  isWorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'

const DesktopWorkspacePromptContributor: CapabilityPromptContributor = {
  id: 'velaros.desktop.active-workspace',
  priority: 100,
  getSegments: (snapshot) => {
    const scope = asRecord(snapshot)?.activeCapabilityScope
    if (!isWorkspaceSpaceKind(scope)) return []
    const contract = getSpaceDescriptor(scope).agentWorkspaceContract
    if (!contract) return []
    return [
      createTextPromptSegment({
        id: 'runtime.active-workspace-contract',
        label: 'Active Workspace',
        stability: 'dynamic',
        source: 'runtime',
        priority: PromptSegmentPriority.runtime + 5,
        text: contract,
      }),
    ]
  },
}

export { DesktopWorkspacePromptContributor }
