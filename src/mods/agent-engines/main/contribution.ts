import { defineDesktopModMainContribution } from '../../mainRegistry'
import { AgentEnginesModId } from '../manifest'

import { AgentEngineIpc } from './runtime/Ipc'

export const AgentEnginesModMainContribution = defineDesktopModMainContribution({
  modId: AgentEnginesModId,
  trust: 'bundled-official',
  services: [],
  ipc: [
    {
      id: 'agent-engines.runtime',
      create: (services) =>
        new AgentEngineIpc(
          services.engineSessionService,
          () => services.configService.systemConfig.advancedRuntime.agentEnginesEnabled
        ),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
