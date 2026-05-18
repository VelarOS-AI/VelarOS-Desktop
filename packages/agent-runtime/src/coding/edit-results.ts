import { hasRelevantVerificationPaths } from './paths'

class EditResults {
  private readonly editTools: Set<string>
  private readonly officeTools: Set<string>

  constructor(options: {
    editToolNames: readonly string[]
    officeToolNames: readonly string[]
  }) {
    this.editTools = new Set(options.editToolNames)
    this.officeTools = new Set(options.officeToolNames)
  }

  public isWorkspaceEditTool(toolName: string): boolean {
    return this.editTools.has(toolName)
  }

  public isSkippedOrUnchangedResult(result: unknown): boolean {
    if (!result || typeof result !== 'object') {
      return false
    }

    const record = result as { skipped?: unknown; changed?: unknown }
    return Object.is(record.skipped, true) || Object.is(record.changed, false)
  }

  public isNonCodingArtifactEdit(toolName: string, result: unknown): boolean {
    if (this.officeTools.has(toolName)) {
      return true
    }

    if (!this.editTools.has(toolName)) {
      return false
    }

    const modifiedPaths = this.extractModifiedPaths(result)
    return !modifiedPaths.isEmpty && !hasRelevantVerificationPaths(modifiedPaths)
  }

  public extractModifiedPaths(result: unknown): string[] {
    if (!result || typeof result !== 'object') {
      return []
    }

    const paths: string[] = []

    // @velaros/workspace kernel: applyEdit / rollback / run_batch returns changedFiles: string[]
    const changedFiles = (result as { changedFiles?: unknown }).changedFiles
    if (Array.isArray(changedFiles)) {
      changedFiles.forEach((p) => {
        if (typeof p === 'string' && p) paths.push(p)
      })
    }

    // Legacy result shapes: path, fromPath, toPath
    for (const key of ['path', 'fromPath', 'toPath'] as const) {
      const value = (result as Record<string, unknown>)[key]
      if (typeof value === 'string' && value) {
        paths.push(value)
      }
    }

    const files = (result as { files?: unknown }).files
    if (Array.isArray(files)) {
      files.forEach((file) => {
        if (!file || typeof file !== 'object') {
          return
        }

        for (const key of ['path', 'fromPath', 'toPath'] as const) {
          const value = (file as Record<string, unknown>)[key]
          if (typeof value === 'string' && value) {
            paths.push(value)
          }
        }
      })
    }

    return [...new Set(paths)]
  }
}

export { EditResults }
export { EditResults as CodingSessionEditResultHelper }
