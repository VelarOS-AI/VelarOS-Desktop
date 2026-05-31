import type { SystemLocalAttachmentFileResult } from '@shared/types'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'

export const LIGHT_EDITOR_SESSION_ID = 'light-window'
export const LIGHT_EDITOR_MAX_CHARS = 300_000

export function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).findLast((value) => !!value) ?? path
}

export function parentPathFromPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '')
  const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return index > 0 ? normalized.slice(0, index) : ''
}

function countLines(content: string): number {
  return content ? content.split('\n').length : 1
}

export function decodeFileContent(file: SystemLocalAttachmentFileResult): {
  content: string
  totalLines: number
  truncated: boolean
} {
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(file.data)
  const truncated = decoded.length > LIGHT_EDITOR_MAX_CHARS
  const content = truncated ? decoded.slice(0, LIGHT_EDITOR_MAX_CHARS) : decoded

  return {
    content,
    totalLines: countLines(decoded),
    truncated,
  }
}

export function buildLightEditorTab(file: SystemLocalAttachmentFileResult): WorkbenchLightEditorTab {
  const decoded = decodeFileContent(file)

  return {
    id: file.path,
    projectRoot: parentPathFromPath(file.path),
    path: fileNameFromPath(file.path),
    content: decoded.content,
    size: file.size,
    modifiedAt: file.lastModified,
    totalLines: decoded.totalLines,
    truncated: decoded.truncated,
    sourceLabel: file.path,
  }
}
