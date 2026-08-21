import { createBrowserKernelModule } from '@velaros-ai/browser/runtime'

import { defineDesktopModMainContribution } from '../../mainRegistry'
import { BrowserModId } from '../manifest'

export const BrowserModMainContribution = defineDesktopModMainContribution({
  modId: BrowserModId,
  trust: 'bundled-official',
  services: [],
  ipc: [],
  lifecycle: [],
  kernelModules: [
    {
      id: 'velaros.browser.electron',
      create: (services) =>
        createBrowserKernelModule({ runtime: services.executionRuntime.browserRuntime }),
    },
  ],
  capabilities: [],
})
