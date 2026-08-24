import { defineDesktopModMainContribution } from '../../mainRegistry'
import { ImageGenerationModId } from '../identity'
import {
  bindMediaGenerationConfigService,
} from '../shared/main'
import { MediaGenerationSettingsIpc } from '../shared/main/MediaIpc'

export const ImageGenerationModMainContribution = defineDesktopModMainContribution({
  modId: ImageGenerationModId,
  trust: 'bundled-official',
  services: [
    {
      id: 'image-generation.settings',
      initialize: (services) => bindMediaGenerationConfigService(services.configService),
    },
  ],
  ipc: [
    {
      id: 'media-generation.settings',
      create: () => new MediaGenerationSettingsIpc(),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
