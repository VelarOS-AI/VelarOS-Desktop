import { DesktopIpc } from '../../../main/desktop/Ipc'
import { defineDesktopModMainContribution } from '../../mainRegistry'
import { SystemModId } from '../manifest'

export const SystemModMainContribution = defineDesktopModMainContribution({
  modId: SystemModId,
  trust: 'bundled-official',
  services: [],
  ipc: [
    {
      id: 'system.desktop',
      create: (services) =>
        new DesktopIpc(
          services.desktopSpaceService,
          services.appResourcePluginService,
          services.appResourcePluginInstaller,
          services.configService,
          services.whisperTranscriptionService,
          services.modService,
          services.officialModMarketClient,
          services.modCapabilityBroker
        ),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
