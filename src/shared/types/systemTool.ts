import type { WorkspaceCommandResult } from './workspace'

export type SystemToolAvailabilityState = 'unknown' | 'available' | 'missing' | 'installed'

export interface SystemToolPromptHint {
  toolId: string
  label: string
  commands: string[]
  availableCommand: string
  path: string | null
  prompt: string
}

export interface SystemToolInstallSuggestion {
  id: string
  toolId: string
  label: string
  command: string
  packageName: string
  reason: string
  installCommand: string | null
  installAvailable: boolean
  detectedAt: number
  triggeredBy: {
    scope: 'workspace' | 'system'
    command: string
  }
}

export interface SystemToolInstallSuggestionBlock {
  type: 'system-tool-install-suggestion'
  suggestion: SystemToolInstallSuggestion
}

export interface SystemToolInstallRequest {
  suggestionId: string
}

export interface SystemToolInstallResult {
  suggestion: SystemToolInstallSuggestion
  installCommand: string | null
  commandResult: WorkspaceCommandResult | null
  installed: boolean
  path: string | null
  message: string
}
