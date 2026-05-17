import type { CompletionResult } from '@codemirror/autocomplete'

import {
  buildLocalWorkbenchEditorSuggestions,
  buildWorkbenchEditorSuggestionRequest,
  shouldAutoOpenWorkbenchEditorSuggestions,
  type WorkbenchEditorSuggestionKind,
} from '@/features/workbench/models/editor/workbenchEditorSuggestions'
import type { WorkbenchProjectContextIndex } from '@/features/workbench/models/project/workbenchProjectContextIndex'

interface WorkbenchCodeMirrorCompletionResultRequest {
  path: Nullable<string>
  language: string
  content: string
  selectionStart: number
  selectionEnd: number
  explicit: boolean
  projectContextIndex: WorkbenchProjectContextIndex
}

const COMPLETION_VALID_FOR = /^[\w$./@-]*$/

function mapSuggestionKind(kind: WorkbenchEditorSuggestionKind): string {
  switch (kind) {
    case 'file':
      return 'text'
    case 'keyword':
      return 'keyword'
    case 'project-symbol':
      return 'variable'
    case 'property':
      return 'property'
    case 'symbol':
      return 'variable'
    default:
      return 'text'
  }
}

export function buildWorkbenchCodeMirrorCompletionResult({
  path,
  language,
  content,
  selectionStart,
  selectionEnd,
  explicit,
  projectContextIndex,
}: WorkbenchCodeMirrorCompletionResultRequest): Nullable<CompletionResult> {
  const request = buildWorkbenchEditorSuggestionRequest({
    path,
    language,
    content,
    selectionStart,
    selectionEnd,
  })
  const suggestions = buildLocalWorkbenchEditorSuggestions(request, {
    projectContext: projectContextIndex,
  })

  if (!explicit && !shouldAutoOpenWorkbenchEditorSuggestions(request, suggestions)) {
    return null
  }

  if (!suggestions.length) {
    return null
  }

  return {
    from: request.replaceStart,
    to: request.replaceEnd,
    validFor: COMPLETION_VALID_FOR,
    options: suggestions.map((suggestion) => ({
      label: suggestion.label,
      apply: suggestion.insertText,
      type: mapSuggestionKind(suggestion.kind),
      detail: suggestion.detail,
    })),
  }
}
