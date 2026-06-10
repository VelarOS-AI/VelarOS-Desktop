import * as ts from 'typescript'

import type {
  WorkbenchLanguageServiceCompletionItem,
  WorkbenchLanguageServiceRange,
} from '@velaros/core/types'

const MaxCompletionItems = 80
const MaxCompletionDetailResolutions = 16

export function mapTypeScriptCompletionKind(kind: ts.ScriptElementKind): string {
  switch (kind) {
    case ts.ScriptElementKind.memberVariableElement:
    case ts.ScriptElementKind.variableElement:
    case ts.ScriptElementKind.localVariableElement:
    case ts.ScriptElementKind.globalVariableElement:
      return 'variable'
    case ts.ScriptElementKind.memberFunctionElement:
    case ts.ScriptElementKind.functionElement:
    case ts.ScriptElementKind.localFunctionElement:
    case ts.ScriptElementKind.globalFunctionElement:
      return 'function'
    case ts.ScriptElementKind.memberGetAccessorElement:
    case ts.ScriptElementKind.memberSetAccessorElement:
    case ts.ScriptElementKind.memberAccessorVariableElement:
    case ts.ScriptElementKind.accessorElement:
    case ts.ScriptElementKind.propertyElement:
      return 'property'
    case ts.ScriptElementKind.methodElement:
    case ts.ScriptElementKind.constructSignatureElement:
    case ts.ScriptElementKind.callSignatureElement:
    case ts.ScriptElementKind.indexSignatureElement:
      return 'method'
    case ts.ScriptElementKind.classElement:
      return 'class'
    case ts.ScriptElementKind.interfaceElement:
      return 'interface'
    case ts.ScriptElementKind.typeElement:
      return 'type'
    case ts.ScriptElementKind.enumElement:
      return 'enum'
    case ts.ScriptElementKind.moduleElement:
    case ts.ScriptElementKind.externalModuleName:
      return 'namespace'
    case ts.ScriptElementKind.keyword:
      return 'keyword'
    case ts.ScriptElementKind.alias:
    case ts.ScriptElementKind.constElement:
      return 'constant'
    case ts.ScriptElementKind.string:
      return 'text'
    default:
      return 'text'
  }
}

function displayPartsToText(parts: readonly ts.SymbolDisplayPart[] | undefined): string | undefined {
  if (!parts?.length) return undefined
  return parts.map((part) => part.text).join('')
}

function rangeFromTextSpan(
  content: string,
  fileName: string,
  textSpan: ts.TextSpan
): Nullable<WorkbenchLanguageServiceRange> {
  const sourceFile = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true)
  const start = sourceFile.getLineAndCharacterOfPosition(textSpan.start)
  const end = sourceFile.getLineAndCharacterOfPosition(textSpan.start + textSpan.length)

  return {
    startLine: start.line + 1,
    startColumn: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
  }
}

function buildCompletionDetail(entry: ts.CompletionEntry): string | undefined {
  const source = displayPartsToText(entry.sourceDisplay)
  const modifiers = entry.kindModifiers?.trim()
  if (source && modifiers) return `${source} · ${modifiers}`
  return source ?? modifiers
}

function shouldResolveCompletionDetails(entry: ts.CompletionEntry, resolvedCount: number): boolean {
  if (resolvedCount >= MaxCompletionDetailResolutions) return false
  return Boolean(entry.source || entry.isSnippet)
}

function collectAdditionalTextEdits(
  details: ts.CompletionEntryDetails,
  files: Map<string, string>
): WorkbenchLanguageServiceCompletionItem['additionalTextEdits'] {
  const edits: NonNullable<WorkbenchLanguageServiceCompletionItem['additionalTextEdits']> = []

  for (const action of details.codeActions ?? []) {
    for (const change of action.changes) {
      const content = files.get(change.fileName) ?? ''
      for (const textChange of change.textChanges) {
        const range = rangeFromTextSpan(content, change.fileName, textChange.span)
        if (!range) continue
        edits.push({
          path: change.fileName,
          range,
          newText: textChange.newText,
        })
      }
    }
  }

  return edits.isEmpty ? undefined : edits
}

export function buildTypeScriptCompletionItems({
  service,
  fileName,
  offset,
  files,
  toRelativePath,
}: {
  service: ts.LanguageService
  fileName: string
  offset: number
  files: Map<string, string>
  toRelativePath: (absolutePath: string) => Nullable<string>
}): WorkbenchLanguageServiceCompletionItem[] {
  const completions = service.getCompletionsAtPosition(fileName, offset, {
    includeCompletionsForModuleExports: true,
    includeCompletionsWithInsertText: true,
    includeAutomaticOptionalChainCompletions: true,
    includeCompletionsForImportStatements: true,
    includeCompletionsWithClassMemberSnippets: true,
    includeCompletionsWithObjectLiteralMethodSnippets: true,
    includeCompletionsWithSnippetText: true,
    useLabelDetailsInCompletionEntries: true,
  })

  if (!completions?.entries.length) return []

  let resolvedCount = 0
  const items: WorkbenchLanguageServiceCompletionItem[] = []

  for (const entry of completions.entries.slice(0, MaxCompletionItems)) {
    let insertText = entry.insertText ?? entry.name
    let documentation: string | undefined
    let additionalTextEdits: WorkbenchLanguageServiceCompletionItem['additionalTextEdits']
    let isSnippet = entry.isSnippet

    if (shouldResolveCompletionDetails(entry, resolvedCount)) {
      const details = service.getCompletionEntryDetails(
        fileName,
        offset,
        entry.name,
        undefined,
        entry.source,
        undefined,
        entry
      )

      if (details) {
        resolvedCount += 1
        insertText = details.insertText ?? insertText
        if (entry.source) {
          documentation = displayPartsToText(details.documentation)
        }
        isSnippet = details.isSnippet ?? isSnippet
        additionalTextEdits = collectAdditionalTextEdits(details, files)?.map((edit) => {
          const relativePath = toRelativePath(edit.path)
          if (!relativePath) return null
          return {
            ...edit,
            path: relativePath,
          }
        }).filter((edit): edit is NonNullable<typeof edit> => isPresent(edit))
      }
    }

    items.push({
      label: entry.name,
      kind: mapTypeScriptCompletionKind(entry.kind),
      detail: entry.labelDetails?.detail ?? buildCompletionDetail(entry),
      returnType: entry.labelDetails?.description,
      documentation,
      insertText,
      sortText: entry.sortText,
      filterText: entry.filterText,
      isSnippet,
      additionalTextEdits,
    })
  }

  return items
}
