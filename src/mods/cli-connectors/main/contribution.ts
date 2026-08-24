import { defineDesktopModMainContribution } from '../../mainRegistry'
import { CliConnectorsModId } from '../identity'

import { getCliConnectorService } from './runtime/Service'
import { CliConnectorsIpc } from './Ipc'

export const CliConnectorsModMainContribution = defineDesktopModMainContribution({
  modId: CliConnectorsModId,
  trust: 'bundled-official',
  services: [],
  ipc: [
    {
      id: 'cli-connectors.runtime',
      create: (services) =>
        new CliConnectorsIpc(getCliConnectorService(), () =>
          services.modService.isModActive(CliConnectorsModId)
        ),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
