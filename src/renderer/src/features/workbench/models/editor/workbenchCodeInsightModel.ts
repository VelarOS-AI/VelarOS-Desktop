import type {
  WorkbenchLanguageServiceDiagnostic,
  WorkbenchRunCommandResult,
} from '@velaros/core/types'
import {
  buildWorkbenchEditorProblems,
  type WorkbenchEditorProblemKind,
} from '@/features/workbench/models/editor/workbenchEditorModel'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'

export type WorkbenchProblemLocationKind = WorkbenchEditorProblemKind | 'command' | 'diagnostic'
export type WorkbenchProblemLocationSeverity = 'error' | 'hint' | 'warning'
export type WorkbenchProblemLocationSource = 'command' | 'editor'

export interface WorkbenchProblemLocation {
  id: string
  kind: WorkbenchProblemLocationKind
  severity: WorkbenchProblemLocationSeverity
  path: string
  fileName: string
  isActiveFile: boolean
  line: number
  column: number
  excerpt: string
  source: WorkbenchProblemLocationSource
}

const MAX_PROBLEM_LOCATIONS = 200
const MAX_COMMAND_PROBLEM_LOCATIONS = 80
const COMMAND_MESSAGE_LIMIT = 220

const COMMAND_LOCATION_PATTERNS = [
  /^(?<path>(?:[A-Za-z]:)?[^:\n()]+?\.[A-Za-z0-9_.-]+)\((?<line>\d+),(?<column>\d+)\):\s*(?<message>.+)$/,
  /^(?<path>(?:[A-Za-z]:)?[^:\n]+?\.[A-Za-z0-9_.-]+):(?<line>\d+):(?<column>\d+):\s*(?<message>.+)$/,
  /^(?<path>(?:[A-Za-z]:)?[^:\n]+?\.[A-Za-z0-9_.-]+):(?<line>\d+):\s*(?<message>.+)$/,
]

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

function truncate(value: string, limit: number): string {
  const trimmed = value.trim()
  if (trimmed.length <= limit) return trimmed

  return `${trimmed.slice(0, limit)}...`
}

function toPortablePath(path: string): string {
  return path
    .replace(/^file:\/\//, '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
}

function normalizeCommandLocationPath(rawPath: string, projectRoot: string): Nullable<string> {
  const path = toPortablePath(rawPath.trim())
  const root = toPortablePath(projectRoot).replace(/\/+$/g, '')
  const normalizedPath = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path

  if (
    !normalizedPath ||
    normalizedPath.startsWith('/') ||
    normalizedPath.startsWith('../') ||
    normalizedPath.includes('/node_modules/') ||
    normalizedPath.startsWith('node_modules/') ||
    normalizedPath.startsWith('<')
  ) return null

  return normalizedPath
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = +(value ?? Number.NaN)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function commandSeverity(message: string): WorkbenchProblemLocationSeverity {
  return /\b(error|failed|failure|exception|fatal)\b/i.test(message) ? 'error' : 'warning'
}

function buildCommandProblemLocations({
  commandResult,
  selectedFilePath,
}: {
  commandResult: Nullable<WorkbenchRunCommandResult>
  selectedFilePath: Nullable<string>
}): WorkbenchProblemLocation[] {
  if (!commandResult || commandResult.success) return []

  const lines = [commandResult.stderr, commandResult.stdout].filter((value) => !!value).join('\n').split('\n')
  const locations: WorkbenchProblemLocation[] = []
  const seen = new Set<string>()

  for (const line of lines) {
    if (locations.length >= MAX_COMMAND_PROBLEM_LOCATIONS) {
      break
    }

    const trimmedLine = line.trim()
    if (!trimmedLine) {
      continue
    }

    const match = COMMAND_LOCATION_PATTERNS.map((pattern) => pattern.exec(trimmedLine)).find(
      (candidate): candidate is RegExpExecArray => !!candidate
    )
    const groups = match?.groups
    if (!groups) {
      continue
    }

    const path = normalizeCommandLocationPath(groups.path ?? '', commandResult.projectRoot)
    if (!path) {
      continue
    }

    const problemLine = parsePositiveInteger(groups.line, 1)
    const column = parsePositiveInteger(groups.column, 1)
    const excerpt = truncate(groups.message ?? trimmedLine, COMMAND_MESSAGE_LIMIT)
    const key = `${path}:${problemLine}:${column}:${excerpt}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)

    locations.push({
      id: `command:${key}`,
      kind: 'command',
      severity: commandSeverity(excerpt),
      path,
      fileName: fileNameFromPath(path),
      isActiveFile: path === selectedFilePath,
      line: problemLine,
      column,
      excerpt,
      source: 'command',
    })
  }

  return locations
}

function severityRank(severity: WorkbenchProblemLocationSeverity): number {
  switch (severity) {
    case 'error': {
      return 0
    }
    case 'warning': {
      return 1
    }
    default: {
      return 2
    }
  }
}

function mapLanguageServiceDiagnosticSeverity(
  severity: WorkbenchLanguageServiceDiagnostic['severity']
): WorkbenchProblemLocationSeverity {
  if (severity === 'error') return 'error'
  if (severity === 'warning') return 'warning'
  return 'hint'
}

function buildLanguageServiceProblemLocations({
  diagnosticsByPath,
  selectedFilePath,
}: {
  diagnosticsByPath: ReadonlyMap<string, readonly WorkbenchLanguageServiceDiagnostic[]>
  selectedFilePath: Nullable<string>
}): WorkbenchProblemLocation[] {
  const locations: WorkbenchProblemLocation[] = []

  for (const [path, diagnostics] of diagnosticsByPath) {
    for (const diagnostic of diagnostics) {
      locations.push({
        id: `diagnostic:${path}:${diagnostic.range.startLine}:${diagnostic.range.startColumn}:${diagnostic.message}`,
        kind: 'diagnostic',
        severity: mapLanguageServiceDiagnosticSeverity(diagnostic.severity),
        path,
        fileName: fileNameFromPath(path),
        isActiveFile: path === selectedFilePath,
        line: diagnostic.range.startLine,
        column: diagnostic.range.startColumn,
        excerpt: truncate(diagnostic.message, COMMAND_MESSAGE_LIMIT),
        source: 'editor',
      })
    }
  }

  return locations
}

export function buildWorkbenchProblemLocations({
  commandResult = null,
  openTabs,
  selectedFilePath,
  diagnosticsByPath = new Map(),
}: {
  commandResult?: LooseOptional<WorkbenchRunCommandResult>
  openTabs: WorkbenchOpenEditorTab[]
  selectedFilePath: Nullable<string>
  diagnosticsByPath?: ReadonlyMap<string, readonly WorkbenchLanguageServiceDiagnostic[]>
}): WorkbenchProblemLocation[] {
  const languageServiceProblems = buildLanguageServiceProblemLocations({
    diagnosticsByPath,
    selectedFilePath,
  })
  const editorProblems = openTabs.flatMap((tab) =>
    buildWorkbenchEditorProblems(tab.content).map((problem) => ({
      ...problem,
      id: `${tab.path}:${problem.id}`,
      path: tab.path,
      fileName: fileNameFromPath(tab.path),
      isActiveFile: tab.path === selectedFilePath,
      source: 'editor' as const,
    }))
  )
  const commandProblems = buildCommandProblemLocations({ commandResult, selectedFilePath })

  return [...commandProblems, ...languageServiceProblems, ...editorProblems]
    .sort((left, right) => {
      if (left.isActiveFile !== right.isActiveFile) return left.isActiveFile ? -1 : 1

      const severityDelta = severityRank(left.severity) - severityRank(right.severity)
      if (severityDelta) return severityDelta

      if (left.source !== right.source) return left.source === 'command' ? -1 : 1

      return (
        left.path.localeCompare(right.path) || left.line - right.line || left.column - right.column
      )
    })
    .slice(0, MAX_PROBLEM_LOCATIONS)
}
