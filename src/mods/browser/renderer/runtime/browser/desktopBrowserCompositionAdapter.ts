import type { BrowserCompositionAdapter } from '@velaros-ai/velaros/browser'

import { useDesktopControlledBrowserSurface } from './useDesktopControlledBrowserSurface'

export const desktopBrowserCompositionAdapter: BrowserCompositionAdapter = {
  useControlledSurface: useDesktopControlledBrowserSurface,
}
