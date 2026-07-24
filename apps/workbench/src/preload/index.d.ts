import type { WorkbenchProjectHubBridge } from '../shared/projectHub'
import type { WorkbenchFsBridge } from '../shared/workbenchFs'
import type { WorkbenchLanguageBridge } from '../shared/workbenchLanguage'

declare global {
  interface Window {
    velarosWorkbenchProjectHub: WorkbenchProjectHubBridge
    velarosWorkbenchFs: WorkbenchFsBridge
    velarosWorkbenchLanguage: WorkbenchLanguageBridge
  }
}

export {}
