import type { BrowserCompositionAdapter } from '@velaros-ai/capabilities/browser'

import { useDesktopControlledBrowserSurface } from './useDesktopControlledBrowserSurface'

export const desktopBrowserCompositionAdapter: BrowserCompositionAdapter = {
  useControlledSurface: useDesktopControlledBrowserSurface,
}
