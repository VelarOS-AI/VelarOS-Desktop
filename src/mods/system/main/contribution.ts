import { SystemIpc } from './Ipc'
import { ModIpc } from '@main/kernel/Ipc'
import { BrowserIpc } from '../../browser/main/Ipc'
import { ProjectWorkspaceIpc } from '../../project/main/WorkspaceIpc'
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
        new SystemIpc(services.systemDomainService, services.workspaceRootService),
    },
    {
      id: 'system.mods',
      create: (services) =>
        new ModIpc(
          services.modService,
          services.officialModMarketClient,
          services.modCapabilityBroker
        ),
    },
    { id: 'system.browser', create: (services) => new BrowserIpc(services.browserService) },
    {
      id: 'system.project',
      create: (services) =>
        new ProjectWorkspaceIpc(
          services.workspaceDomainService,
          services.workspaceRootService,
          services.projectDiscoveryService,
          services.projectGitService
        ),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
