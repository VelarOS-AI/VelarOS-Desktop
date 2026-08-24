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
          () => services.modService.isModActive(AgentEnginesModId)
        ),
    },
  ],
  lifecycle: [
    {
      id: 'agent-engines.runtime-cleanup',
      // 停用必须先终止真实 driver、补齐终态帧并收敛 WAL；不能只让 renderer 入口消失。
      onDisabled: (services) => services.chatService.disposeEngineRuntime(),
    },
  ],
  kernelModules: [],
  capabilities: [],
})
