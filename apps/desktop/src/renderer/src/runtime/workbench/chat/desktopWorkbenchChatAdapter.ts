import type { WorkbenchChatCompositionAdapter } from '@velaros/workbench/composition'

import { DesktopWorkbenchChatSessionSurface } from './DesktopWorkbenchChatSessionSurface'
import { useDesktopWorkbenchChatProjectRuntime } from './useDesktopWorkbenchChatProjectRuntime'

export const desktopWorkbenchChatAdapter: WorkbenchChatCompositionAdapter = {
  useProjectRuntime: useDesktopWorkbenchChatProjectRuntime,
  SessionSurface: DesktopWorkbenchChatSessionSurface,
}
