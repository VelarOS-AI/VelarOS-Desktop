import { defineDesktopModMainContribution } from '../../mainRegistry'
import { ProjectModId } from '../manifest'

import { ProjectSurfaceIpc } from './Ipc'

export const ProjectModMainContribution = defineDesktopModMainContribution({
  modId: ProjectModId,
  trust: 'bundled-official',
  services: [],
  ipc: [
    {
      id: 'project.surface',
      create: (services) => new ProjectSurfaceIpc(services.projectSurfaceService),
    },
  ],
  lifecycle: [
    {
      id: 'project.code-intelligence',
      onDisabled: (services) => services.projectSurfaceService.deactivateCodeIntelligence(),
    },
  ],
  kernelModules: [],
  capabilities: [],
})
