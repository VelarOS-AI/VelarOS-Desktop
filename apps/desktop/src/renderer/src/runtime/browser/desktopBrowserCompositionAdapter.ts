import type { BrowserCompositionAdapter } from '@velaros/browser-composition'

import { useDesktopControlledBrowserSurface } from './useDesktopControlledBrowserSurface'

export const desktopBrowserCompositionAdapter: BrowserCompositionAdapter = {
  useControlledSurface: useDesktopControlledBrowserSurface,
}
