import type { WorkbenchCommandHistoryItem } from '@/features/workbench/models/commands/workbenchCommandHistory'
import type { WorkbenchRunConfiguration } from '@/features/workbench/models/commands/workbenchRunConfigurations'
import type { WorkbenchProjectContextFile } from '@/features/workbench/models/project/workbenchProjectContextIndex'

export interface WorkbenchTerminalCompletionSuggestion {
  value: string
  label: string
  detail: string
  replacementStart: number
}

function getCurrentToken(input: string): { token: string; start: number } {
  const beforeCursor = input
  const match = beforeCursor.match(/(?:^|\s)(["']?)([^\s"'`]*)$/)
  if (!match) {
    return { token: beforeCursor, start: 0 }
  }

  const token = match[2] ?? ''
  return {
    token,
    start: beforeCursor.length - token.length,
  }
}

function quotePath(path: string): string {
  return /^[\w@./:-]+$/.test(path) ? path : JSON.stringify(path)
}

function uniqueSuggestions(
  suggestions: WorkbenchTerminalCompletionSuggestion[],
  limit: number
): WorkbenchTerminalCompletionSuggestion[] {
  const seen = new Set<string>()
  const unique: WorkbenchTerminalCompletionSuggestion[] = []

  for (const suggestion of suggestions) {
    const key = `${suggestion.replacementStart}:${suggestion.value}`
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    unique.push(suggestion)
    if (unique.length >= limit) {
      break
    }
  }

  return unique
}

export function buildWorkbenchTerminalCompletionSuggestions({
  commandHistory,
  files,
  input,
  runConfigurations,
  limit = 8,
}: {
  commandHistory: WorkbenchCommandHistoryItem[]
  files: WorkbenchProjectContextFile[]
  input: string
  runConfigurations: WorkbenchRunConfiguration[]
  limit?: number
}): WorkbenchTerminalCompletionSuggestion[] {
  const trimmedInput = input.trimStart()
  const lowerInput = trimmedInput.toLowerCase()
  const token = getCurrentToken(input)
  const lowerToken = token.token.toLowerCase()
  const suggestions: WorkbenchTerminalCompletionSuggestion[] = []

  if (!trimmedInput || !input.includes(' ')) {
    runConfigurations.forEach((configuration) => {
      if (!lowerInput || configuration.command.toLowerCase().includes(lowerInput)) {
        suggestions.push({
          value: configuration.command,
          label: configuration.label,
          detail: configuration.source,
          replacementStart: 0,
        })
      }
    })

    commandHistory.forEach((item) => {
      if (!lowerInput || item.command.toLowerCase().includes(lowerInput)) {
        suggestions.push({
          value: item.command,
          label: item.command,
          detail: 'history',
          replacementStart: 0,
        })
      }
    })
  }

  if (lowerToken.length >= 1) {
    files
      .filter((file) => file.path.toLowerCase().includes(lowerToken))
      .slice(0, limit)
      .forEach((file) => {
        suggestions.push({
          value: quotePath(file.path),
          label: file.path,
          detail: file.language,
          replacementStart: token.start,
        })
      })
  }

  return uniqueSuggestions(suggestions, limit)
}

export function applyWorkbenchTerminalCompletion(
  input: string,
  suggestion: WorkbenchTerminalCompletionSuggestion
): string {
  return `${input.slice(0, suggestion.replacementStart)}${suggestion.value}`
}
