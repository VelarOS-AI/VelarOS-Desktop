import { defineDesktopModMainContribution } from '../../mainRegistry'
import { DevelopmentModId } from '../manifest'

import { disposeCodeIntelligenceRuntime } from './Runtime'

export const DevelopmentModMainContribution = defineDesktopModMainContribution({
  modId: DevelopmentModId,
  trust: 'bundled-official',
  services: [
    {
      id: 'development.code-intelligence',
      initialize: () => undefined,
      dispose: () => disposeCodeIntelligenceRuntime(),
    },
  ],
  ipc: [],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
