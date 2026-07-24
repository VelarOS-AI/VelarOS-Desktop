import type { WorkbenchProjectHubBridge } from '../shared/projectHub'
import type { WorkbenchFsBridge } from '../shared/workbenchFs'

declare global {
  interface Window {
    velarosWorkbenchProjectHub: WorkbenchProjectHubBridge
    velarosWorkbenchFs: WorkbenchFsBridge
  }
}

export {}
