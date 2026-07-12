import { rendererIpc } from '@/ipc'

type WorkbenchLanguageServiceCompletionsPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceCompletions
>[0]
type WorkbenchLanguageServiceDefinitionPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceDefinition
>[0]
type WorkbenchLanguageServiceDiagnosticsPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceDiagnostics
>[0]
type WorkbenchLanguageServiceRenamePayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceRename
>[0]
type WorkbenchLanguageServiceHoverPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceHover
>[0]
type WorkbenchLanguageServiceReferencesPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceReferences
>[0]
type WorkbenchLanguageServiceSignatureHelpPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceSignatureHelp
>[0]
type WorkbenchLanguageServiceFormatPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceFormat
>[0]
type WorkbenchLanguageServiceDocumentSymbolsPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceDocumentSymbols
>[0]
type WorkbenchLanguageServiceDocumentHighlightsPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceDocumentHighlights
>[0]
type WorkbenchLanguageServiceInlayHintsPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceInlayHints
>[0]

type WorkbenchInlineCompletionPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchInlineCompletion
>[0]

export function getWorkbenchLanguageServiceCompletions(
  payload: WorkbenchLanguageServiceCompletionsPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceCompletions> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceCompletions(payload)
}

export function getWorkbenchInlineCompletion(
  payload: WorkbenchInlineCompletionPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchInlineCompletion> {
  return rendererIpc.workbench.getWorkbenchInlineCompletion(payload)
}

export function getWorkbenchLanguageServiceDefinition(
  payload: WorkbenchLanguageServiceDefinitionPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceDefinition> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceDefinition(payload)
}

export function getWorkbenchLanguageServiceDiagnostics(
  payload: WorkbenchLanguageServiceDiagnosticsPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceDiagnostics> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceDiagnostics(payload)
}

export function getWorkbenchLanguageServiceRename(
  payload: WorkbenchLanguageServiceRenamePayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceRename> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceRename(payload)
}

export function getWorkbenchLanguageServiceHover(
  payload: WorkbenchLanguageServiceHoverPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceHover> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceHover(payload)
}

export function getWorkbenchLanguageServiceReferences(
  payload: WorkbenchLanguageServiceReferencesPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceReferences> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceReferences(payload)
}

export function getWorkbenchLanguageServiceSignatureHelp(
  payload: WorkbenchLanguageServiceSignatureHelpPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceSignatureHelp> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceSignatureHelp(payload)
}

export function getWorkbenchLanguageServiceFormat(
  payload: WorkbenchLanguageServiceFormatPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceFormat> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceFormat(payload)
}

export function getWorkbenchLanguageServiceDocumentSymbols(
  payload: WorkbenchLanguageServiceDocumentSymbolsPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceDocumentSymbols> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceDocumentSymbols(payload)
}

export function getWorkbenchLanguageServiceDocumentHighlights(
  payload: WorkbenchLanguageServiceDocumentHighlightsPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceDocumentHighlights> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceDocumentHighlights(payload)
}

export function getWorkbenchLanguageServiceInlayHints(
  payload: WorkbenchLanguageServiceInlayHintsPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceInlayHints> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceInlayHints(payload)
}
