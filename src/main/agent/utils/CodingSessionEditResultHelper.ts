import { ToolCategoryToolNames } from '../../tools/ToolCollections'
import { hasVerificationRelevantModifiedPaths } from './CodingVerificationPathHelper'

const EDIT_TOOLS = new Set(ToolCategoryToolNames['workspace-edit'])
const OFFICE_TOOLS = new Set(ToolCategoryToolNames.office)

class CodingSessionEditResultHelper {
  isWorkspaceEditTool(toolName: string): boolean {
    return EDIT_TOOLS.has(toolName)
  }

  isSkippedOrUnchangedResult(result: unknown): boolean {
    if (!result || typeof result !== 'object') {
      return false
    }

    const record = result as { skipped?: unknown; changed?: unknown }
    return record.skipped === true || record.changed === false
  }

  isNonCodingArtifactEdit(toolName: string, result: unknown): boolean {
    if (OFFICE_TOOLS.has(toolName)) {
      return true
    }

    if (!EDIT_TOOLS.has(toolName)) {
      return false
    }

    const modifiedPaths = this.extractModifiedPaths(result)
    return modifiedPaths.length > 0 && !hasVerificationRelevantModifiedPaths(modifiedPaths)
  }

  extractModifiedPaths(result: unknown): string[] {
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

export { CodingSessionEditResultHelper }
