import { defineDesktopModMainContribution } from '../../mainRegistry'
import { WebSearchModId } from '../identity'

import { WebSearchSettingsIpc } from './Ipc'
import { bindWebSearchConfigService } from './runtime'

export const WebSearchModMainContribution = defineDesktopModMainContribution({
  modId: WebSearchModId,
  trust: 'bundled-official',
  services: [
    {
      id: 'web-search.settings',
      initialize: (services) => {
        bindWebSearchConfigService(services.configService)
      },
    },
  ],
  ipc: [
    {
      id: 'web-search.settings',
      create: () => new WebSearchSettingsIpc(),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
