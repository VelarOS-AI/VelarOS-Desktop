import { useEffect } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { rendererIpc } from '@/ipc'

import { Result } from '@shared/result'
import type { WorkbenchDirectoryEntry } from '@shared/types'
import {
  buildPackageScriptCommandSuggestions,
  inferPackageManagerCommand,
  type WorkbenchCommandSuggestion,
} from '@/features/workbench/models/commands/workbenchCommandSuggestions'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

interface UseWorkbenchCommandPackageSuggestionsOptions {
  activeProject: WorkbenchProject | null
  rootEntries: WorkbenchDirectoryEntry[]
  rootEntrySignature: string
  activeProjectRef: MutableRefObject<WorkbenchProject | null>
  setCommandSuggestions: Dispatch<SetStateAction<WorkbenchCommandSuggestion[]>>
  setCommandInput: Dispatch<SetStateAction<string>>
}

export function useWorkbenchCommandPackageSuggestions({
  activeProject,
  rootEntries,
  rootEntrySignature,
  activeProjectRef,
  setCommandSuggestions,
  setCommandInput,
}: UseWorkbenchCommandPackageSuggestionsOptions): void {
  useEffect(() => {
    async function loadCommandSuggestions(): Promise<void> {
      if (
        !activeProject ||
        !rootEntries.some((entry) => entry.type === 'file' && entry.name === 'package.json')
      ) {
        setCommandSuggestions([])
        return
      }

      const owningProjectId = activeProject.id

      try {
        const packageJson = Result.unwrap(
          await rendererIpc.readWorkbenchFile({
            projectRoot: activeProject.rootPath,
            path: 'package.json',
            maxChars: 80_000,
          })
        )

        if (activeProjectRef.current?.id !== owningProjectId) {
          return
        }

        const suggestions = buildPackageScriptCommandSuggestions(
          packageJson.content,
          inferPackageManagerCommand(rootEntries)
        )

        setCommandSuggestions(suggestions)
        setCommandInput((current) => current || suggestions[0]?.command || '')
      } catch {
        if (activeProjectRef.current?.id !== owningProjectId) {
          return
        }

        setCommandSuggestions([])
      }
    }

    void loadCommandSuggestions()
  }, [
    activeProject?.id,
    activeProject?.rootPath,
    activeProjectRef,
    rootEntries,
    rootEntrySignature,
    setCommandInput,
    setCommandSuggestions,
  ])
}
