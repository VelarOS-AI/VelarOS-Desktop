import { rendererIpc } from '@/ipc'

type WorkbenchLanguageServiceCompletionsPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceCompletions
>[0]
type WorkbenchLanguageServiceDefinitionPayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceDefinition
>[0]
type WorkbenchLanguageServiceRenamePayload = Parameters<
  typeof rendererIpc.workbench.getWorkbenchLanguageServiceRename
>[0]

export function getWorkbenchLanguageServiceCompletions(
  payload: WorkbenchLanguageServiceCompletionsPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceCompletions> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceCompletions(payload)
}

export function getWorkbenchLanguageServiceDefinition(
  payload: WorkbenchLanguageServiceDefinitionPayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceDefinition> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceDefinition(payload)
}

export function getWorkbenchLanguageServiceRename(
  payload: WorkbenchLanguageServiceRenamePayload
): ReturnType<typeof rendererIpc.workbench.getWorkbenchLanguageServiceRename> {
  return rendererIpc.workbench.getWorkbenchLanguageServiceRename(payload)
}
