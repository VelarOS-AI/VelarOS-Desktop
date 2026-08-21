import { defineDesktopModMainContribution } from '../../mainRegistry'
import { WebAgentBridgeModId } from '../manifest'

import { ExternalAgentBridgeIpc } from './runtime/Ipc'

export const WebAgentBridgeModMainContribution = defineDesktopModMainContribution({
  modId: WebAgentBridgeModId,
  trust: 'bundled-official',
  services: [
    {
      id: 'web-agent-bridge.runtime',
      initialize: () => undefined,
      dispose: (services) => services.externalAgentBridgeService.dispose(),
    },
  ],
  ipc: [
    {
      id: 'web-agent-bridge.runtime',
      create: (services) => new ExternalAgentBridgeIpc(services.externalAgentBridgeService),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
