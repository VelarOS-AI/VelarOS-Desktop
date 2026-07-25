import type { WorkbenchProjectHubBridge } from '../shared/projectHub'
import type { WorkbenchFsBridge } from '../shared/workbenchFs'
import type { WorkbenchGitBridge } from '../shared/workbenchGit'
import type { WorkbenchLanguageBridge } from '../shared/workbenchLanguage'
import type { WorkbenchTerminalBridge } from '../shared/workbenchTerminal'
import type { WorkbenchWatchBridge } from '../shared/workbenchWatch'

declare global {
  interface Window {
    velarosWorkbenchProjectHub: WorkbenchProjectHubBridge
    velarosWorkbenchFs: WorkbenchFsBridge
    velarosWorkbenchGit: WorkbenchGitBridge
    velarosWorkbenchLanguage: WorkbenchLanguageBridge
    velarosWorkbenchTerminal: WorkbenchTerminalBridge
    velarosWorkbenchWatch: WorkbenchWatchBridge
  }
}

export {}
