import type { WorkbenchProjectHubBridge } from '../shared/projectHub'

declare global {
  interface Window {
    velarosWorkbenchProjectHub: WorkbenchProjectHubBridge
  }
}

export {}
