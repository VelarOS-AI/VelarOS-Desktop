import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  WorkbenchLanguageServiceDiagnostic,
  WorkbenchLanguageServiceDocumentSymbol,
} from '@velaros/core/types'

import { useLatest } from '@hooks/generic'
import {
  buildWorkbenchLanguageServiceRequestBase,
  usesWorkbenchBuiltinLanguageService,
  usesWorkbenchTypeScriptLanguageService,
} from '@/features/workbench/models/editor/workbenchCodeMirrorLanguageService'
import {
  getWorkbenchLanguageServiceDiagnostics,
  getWorkbenchLanguageServiceDocumentSymbols,
} from '@/features/workbench/models/editor/workbenchLanguageServiceIpc'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'

const MAX_DIAGNOSTIC_TABS = 8
const DIAGNOSTIC_DEBOUNCE_MS = 1600

export interface WorkbenchLanguageServiceInsights {
  diagnosticsByPath: ReadonlyMap<string, readonly WorkbenchLanguageServiceDiagnostic[]>
  documentSymbols: readonly WorkbenchLanguageServiceDocumentSymbol[]
}

export function useWorkbenchLanguageServiceInsights({
  projectRoot,
  openTabs,
  selectedFilePath,
  editorContent,
}: {
  projectRoot: Nullable<string>
  openTabs: readonly WorkbenchOpenEditorTab[]
  selectedFilePath: Nullable<string>
  editorContent: string
}): WorkbenchLanguageServiceInsights {
  const [diagnosticsByPath, setDiagnosticsByPath] = useState<
    ReadonlyMap<string, readonly WorkbenchLanguageServiceDiagnostic[]>
  >(() => new Map())
  const [documentSymbols, setDocumentSymbols] = useState<
    readonly WorkbenchLanguageServiceDocumentSymbol[]
  >([])
  const diagnosticGenerationRef = useRef(0)
  const symbolGenerationRef = useRef(0)
  const contextRef = useLatest({ projectRoot, openTabs, selectedFilePath, editorContent })

  const diagnosticTargets = useMemo(
    () =>
      openTabs
        .filter((tab) => usesWorkbenchBuiltinLanguageService(tab.path))
        .slice(0, MAX_DIAGNOSTIC_TABS),
    [openTabs]
  )

  useEffect(() => {
    const root = contextRef.current.projectRoot
    if (!root || diagnosticTargets.isEmpty) {
      setDiagnosticsByPath(new Map())
      return undefined
    }

    const generation = ++diagnosticGenerationRef.current
    const timer = setTimeout(() => {
      void (async () => {
        const nextDiagnostics = new Map<string, readonly WorkbenchLanguageServiceDiagnostic[]>()

        await Promise.all(
          diagnosticTargets.map(async (tab) => {
            const content =
              tab.path === contextRef.current.selectedFilePath
                ? contextRef.current.editorContent
                : tab.content

            const result = await getWorkbenchLanguageServiceDiagnostics({
              ...buildWorkbenchLanguageServiceRequestBase({
                projectRoot: root,
                path: tab.path,
                language: fileLanguage(tab.path),
                content,
                openTabs: contextRef.current.openTabs,
              }),
            })

            if (!result.ok) return
            nextDiagnostics.set(
              tab.path,
              result.data.diagnostics.filter((diagnostic) => diagnostic.path === tab.path)
            )
          })
        )

        if (generation !== diagnosticGenerationRef.current) return
        setDiagnosticsByPath(nextDiagnostics)
      })()
    }, DIAGNOSTIC_DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [contextRef, diagnosticTargets])

  useEffect(() => {
    const root = contextRef.current.projectRoot
    const path = contextRef.current.selectedFilePath
    if (!root || !path || !usesWorkbenchTypeScriptLanguageService(path)) {
      setDocumentSymbols([])
      return undefined
    }

    const generation = ++symbolGenerationRef.current
    const timer = setTimeout(() => {
      void (async () => {
        const result = await getWorkbenchLanguageServiceDocumentSymbols({
          ...buildWorkbenchLanguageServiceRequestBase({
            projectRoot: root,
            path,
            language: fileLanguage(path),
            content: contextRef.current.editorContent,
            openTabs: contextRef.current.openTabs,
          }),
        })

        if (generation !== symbolGenerationRef.current) return
        setDocumentSymbols(result.ok ? result.data.symbols : [])
      })()
    }, 240)

    return () => clearTimeout(timer)
  }, [contextRef, editorContent, selectedFilePath])

  return { diagnosticsByPath, documentSymbols }
}
