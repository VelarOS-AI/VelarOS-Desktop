import * as ts from 'typescript'

import type {
  WorkbenchLanguageServiceDisplayPart,
  WorkbenchLanguageServiceDisplayPartKind,
  WorkbenchLanguageServiceDocumentHighlight,
  WorkbenchLanguageServiceDocumentSymbol,
  WorkbenchLanguageServiceFileEdit,
  WorkbenchLanguageServiceHoverResult,
  WorkbenchLanguageServiceLocation,
  WorkbenchLanguageServicePosition,
  WorkbenchLanguageServiceRange,
  WorkbenchLanguageServiceSignatureHelpResult,
  WorkbenchLanguageServiceTextEdit,
} from '@velaros/core/types'

const DISPLAY_PART_KINDS: readonly WorkbenchLanguageServiceDisplayPartKind[] = [
  'aliasName',
  'className',
  'enumName',
  'fieldName',
  'interfaceName',
  'keyword',
  'lineBreak',
  'numericLiteral',
  'stringLiteral',
  'localName',
  'methodName',
  'moduleName',
  'operator',
  'parameterName',
  'propertyName',
  'punctuation',
  'space',
  'text',
  'typeParameterName',
  'enumMemberName',
  'functionName',
  'regularExpressionLiteral',
  'link',
  'linkName',
  'linkText',
]

function displayPartsToText(parts: readonly ts.SymbolDisplayPart[] | undefined): string {
  return parts?.map((part) => part.text).join('') ?? ''
}

function mapDisplayParts(
  parts: readonly ts.SymbolDisplayPart[] | undefined
): readonly WorkbenchLanguageServiceDisplayPart[] {
  return (
    parts?.map((part) => ({
      text: part.text,
      kind: DISPLAY_PART_KINDS[part.kind] ?? 'text',
    })) ?? []
  )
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

function offsetFromPosition(content: string, position: WorkbenchLanguageServicePosition): number {
  if (typeof position.offset === 'number') {
    return Math.min(Math.max(0, position.offset), content.length)
  }

  const lines = content.split('\n')
  const lineIndex = Math.min(Math.max(0, position.line - 1), Math.max(0, lines.length - 1))
  const lineOffset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0)
  return Math.min(lineOffset + Math.max(0, position.column - 1), content.length)
}

function locationFromFileSpan(
  projectRoot: string,
  toRelativePath: (absolutePath: string) => Nullable<string>,
  fileName: string,
  textSpan: ts.TextSpan,
  content: string
): Nullable<WorkbenchLanguageServiceLocation> {
  const relativePath = toRelativePath(fileName)
  const range = rangeFromTextSpan(content, fileName, textSpan)
  if (!relativePath || !range) return null

  return {
    path: relativePath,
    line: range.startLine,
    column: range.startColumn,
    range,
  }
}

function mapNavigationBarKind(kind: ts.ScriptElementKind): WorkbenchLanguageServiceDocumentSymbol['kind'] {
  switch (kind) {
    case ts.ScriptElementKind.classElement:
      return 'class'
    case ts.ScriptElementKind.interfaceElement:
      return 'interface'
    case ts.ScriptElementKind.enumElement:
      return 'enum'
    case ts.ScriptElementKind.memberFunctionElement:
    case ts.ScriptElementKind.functionElement:
      return 'function'
    case ts.ScriptElementKind.methodElement:
      return 'method'
    case ts.ScriptElementKind.memberVariableElement:
    case ts.ScriptElementKind.variableElement:
      return 'variable'
    case ts.ScriptElementKind.typeElement:
      return 'type'
    case ts.ScriptElementKind.constElement:
      return 'constant'
    default:
      return 'symbol'
  }
}

function flattenNavigationBarItems(
  items: readonly ts.NavigationBarItem[],
  content: string,
  fileName: string,
  depth: number,
  bucket: WorkbenchLanguageServiceDocumentSymbol[]
): void {
  for (const item of items) {
    const span = item.spans[0]
    if (span) {
      const range = rangeFromTextSpan(content, fileName, span)
      if (range) {
        bucket.push({
          name: item.text,
          kind: mapNavigationBarKind(item.kind),
          depth,
          line: range.startLine,
          column: range.startColumn,
          range,
        })
      }
    }

    if (item.childItems?.length) {
      flattenNavigationBarItems(item.childItems, content, fileName, depth + 1, bucket)
    }
  }
}

export function buildTypeScriptHoverResult({
  service,
  fileName,
  content,
  position,
}: {
  service: ts.LanguageService
  fileName: string
  content: string
  position: WorkbenchLanguageServicePosition
}): Nullable<WorkbenchLanguageServiceHoverResult> {
  const offset = offsetFromPosition(content, position)
  const quickInfo = service.getQuickInfoAtPosition(fileName, offset)
  if (!quickInfo) return null

  const displayText = displayPartsToText(quickInfo.displayParts)
  const documentation = displayPartsToText(quickInfo.documentation)
  if (!displayText && !documentation) return null

  const displayParts = mapDisplayParts(quickInfo.displayParts)
  const documentationParts = mapDisplayParts(quickInfo.documentation)

  return {
    displayText,
    displayParts: displayParts.length > 0 ? displayParts : undefined,
    documentation: documentation || undefined,
    documentationParts: documentationParts.length > 0 ? documentationParts : undefined,
    tags: quickInfo.tags?.map((tag) => displayPartsToText(tag.text)) ?? [],
  }
}

export function buildTypeScriptReferences({
  service,
  fileName,
  content,
  position,
  files,
  toRelativePath,
}: {
  service: ts.LanguageService
  fileName: string
  content: string
  position: WorkbenchLanguageServicePosition
  files: Map<string, string>
  toRelativePath: (absolutePath: string) => Nullable<string>
}): WorkbenchLanguageServiceLocation[] {
  const offset = offsetFromPosition(content, position)
  const references = service.getReferencesAtPosition(fileName, offset) ?? []

  return references
    .map((reference) =>
      locationFromFileSpan(
        '',
        toRelativePath,
        reference.fileName,
        reference.textSpan,
        files.get(reference.fileName) ?? content
      )
    )
    .filter((location): location is WorkbenchLanguageServiceLocation => location != null)
}

export function buildTypeScriptSignatureHelp({
  service,
  fileName,
  content,
  position,
}: {
  service: ts.LanguageService
  fileName: string
  content: string
  position: WorkbenchLanguageServicePosition
}): Nullable<WorkbenchLanguageServiceSignatureHelpResult> {
  const offset = offsetFromPosition(content, position)
  const help = service.getSignatureHelpItems(fileName, offset, undefined, {
    triggerReason: { kind: 'invoked' },
  })
  if (!help?.items.length) return null

  return {
    activeSignature: help.selectedItemIndex,
    activeParameter: help.argumentIndex,
    signatures: help.items.map((item) => ({
      label: displayPartsToText(item.prefixDisplayParts) + displayPartsToText(item.suffixDisplayParts),
      documentation: displayPartsToText(item.documentation) || undefined,
      parameters: item.parameters.map((parameter) => ({
        label: displayPartsToText(parameter.displayParts),
        documentation: displayPartsToText(parameter.documentation) || undefined,
      })),
    })),
  }
}

export function buildTypeScriptFormatEdits({
  service,
  fileName,
  content,
}: {
  service: ts.LanguageService
  fileName: string
  content: string
}): WorkbenchLanguageServiceTextEdit[] {
  const edits = service.getFormattingEditsForDocument(fileName, {
    ConvertTabsToSpaces: true,
    TabSize: 2,
    IndentSize: 2,
    IndentStyle: ts.IndentStyle.Smart,
    NewLineCharacter: '\n',
  })

  return edits
    .map((edit) => {
      const range = rangeFromTextSpan(content, fileName, edit.span)
      if (!range) return null
      return {
        range,
        newText: edit.newText,
      }
    })
    .filter((edit): edit is WorkbenchLanguageServiceTextEdit => edit != null)
}

export function buildTypeScriptDocumentSymbols({
  service,
  fileName,
  content,
}: {
  service: ts.LanguageService
  fileName: string
  content: string
}): WorkbenchLanguageServiceDocumentSymbol[] {
  const items = service.getNavigationBarItems(fileName) ?? []
  const symbols: WorkbenchLanguageServiceDocumentSymbol[] = []
  flattenNavigationBarItems(items, content, fileName, 0, symbols)
  return symbols
}

export function buildTypeScriptDocumentHighlights({
  service,
  fileName,
  content,
  position,
}: {
  service: ts.LanguageService
  fileName: string
  content: string
  position: WorkbenchLanguageServicePosition
}): WorkbenchLanguageServiceDocumentHighlight[] {
  const offset = offsetFromPosition(content, position)
  const highlights =
    service.getDocumentHighlights(fileName, offset, [
      ts.HighlightSpanKind.none,
      ts.HighlightSpanKind.definition,
      ts.HighlightSpanKind.reference,
      ts.HighlightSpanKind.writtenReference,
    ]) ?? []

  const fileHighlights = highlights.find((entry) => entry.fileName === fileName)?.highlightSpans ?? []

  return fileHighlights
    .map((highlight) => {
      const range = rangeFromTextSpan(content, fileName, highlight.textSpan)
      if (!range) return null
      return {
        range,
        kind: highlight.kind === ts.HighlightSpanKind.writtenReference ? 'write' : 'read',
      }
    })
    .filter((highlight): highlight is WorkbenchLanguageServiceDocumentHighlight => highlight != null)
}
