import { bindMediaGenerationConfigService } from '../../image-generation/shared/main'
import { defineDesktopModMainContribution } from '../../mainRegistry'
import { VideoGenerationModId } from '../identity'

export const VideoGenerationModMainContribution = defineDesktopModMainContribution({
  modId: VideoGenerationModId,
  trust: 'bundled-official',
  services: [
    {
      id: 'video-generation.settings',
      initialize: (services) => bindMediaGenerationConfigService(services.configService),
    },
  ],
  ipc: [],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
