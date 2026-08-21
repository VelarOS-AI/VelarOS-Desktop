import { defineDesktopModMainContribution } from '../../mainRegistry'
import { FlaggedTasksModId } from '../identity'

import { FlaggedTaskIpc } from './runtime/FlaggedTaskIpc'

export const FlaggedTasksModMainContribution = defineDesktopModMainContribution({
  modId: FlaggedTasksModId,
  trust: 'bundled-official',
  services: [],
  ipc: [
    {
      id: 'flagged-tasks.runtime',
      create: (services) => new FlaggedTaskIpc(services.flaggedTaskService),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
