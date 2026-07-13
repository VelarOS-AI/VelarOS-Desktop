import { type ReactElement, useEffect, useRef, useState } from 'react'
import { FileIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros/ui/primitives/display/Text'

import { useMemoizedFn } from '@hooks/generic'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EmptyChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import type { TopToolbarProps } from '@/features/workbench/components/chrome/TopToolbar'
import {
  EditorPanel,
  type WorkbenchEditorPanelAuxiliaryTab,
} from '@/features/workbench/components/editor/EditorPanel'
import type { WorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
import { EMPTY_WORKBENCH_GIT_DECORATIONS } from '@/features/workbench/models/git/workbenchGitModel'
import {
  buildLightEditorTab,
  EMPTY_LIGHT_EDITOR_PROJECT_CONTEXT_INDEX,
} from '@/features/workbench/models/lightEditorModel'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import chatStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'
import workbenchStyles from '@/styles/features/workbench/WorkbenchPage.module.css'

const noop = (): void => undefined
const noopAsync = async (): Promise<void> => undefined

const EmptyTopRunControl: WorkbenchTopRunControl = {
  activeCommand: '',
  options: [],
  isConfigured: false,
  configuredCommand: '',
  isActiveRunning: false,
  run: noop,
  configureCommand: noop,
}

const SystemWorkspaceEditorChrome: TopToolbarProps = {
  gitSessionId: '',
  gitSummary: null,
  onGitRefresh: noopAsync,
  hasGitRepository: false,
  hasUnsavedOpenTabs: false,
  onRepositoryChanged: noop,
  onOpenGitBottomTool: noop,
  onOpenQuickOpen: noop,
  onOpenSettings: noop,
  topRun: EmptyTopRunControl,
  isRunningCommand: false,
  hasActiveRunCommand: false,
  projectAiIndexStatus: null,
  projectAiIndexSkipped: true,
  isStartingProjectAiIndex: false,
  onStartProjectAiIndex: noop,
  codeGraphAvailable: false,
  canOpenCodeGraph: false,
  onOpenCodeGraph: noop,
}

interface ChatSystemWorkspaceStageProps {
  auxiliaryTabs?: WorkbenchEditorPanelAuxiliaryTab[]
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  onRequestedWorkspacePathConsumed?: () => void
  onStageHasEditorTabsChange?: (hasTabs: boolean) => void
  onStageAuxiliaryTabsInactive?: () => void
  requestedWorkspacePath?: LooseOptional<string>
  sessionId: string
}

interface SystemWorkspaceFileError {
  path: string
  message: string
}

export function ChatSystemWorkspaceStage({
  auxiliaryTabs = [],
  onFileActionsChange,
  onRequestedWorkspacePathConsumed,
  onStageHasEditorTabsChange,
  onStageAuxiliaryTabsInactive,
  requestedWorkspacePath = null,
  sessionId,
}: ChatSystemWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const [activeTab, setActiveTab] = useState<Nullable<WorkbenchLightEditorTab>>(null)
  const [loadingPath, setLoadingPath] = useState<Nullable<string>>(null)
  const [fileError, setFileError] = useState<Nullable<SystemWorkspaceFileError>>(null)
  const latestOpenPathRef = useRef<Nullable<string>>(null)
  const hasEditorTabs = !!activeTab || !auxiliaryTabs.isEmpty || !!loadingPath

  const openFile = useMemoizedFn(async (path: string): Promise<void> => {
    const normalizedPath = path.trim()
    if (!normalizedPath) return

    onStageAuxiliaryTabsInactive?.()
    latestOpenPathRef.current = normalizedPath
    setFileError(null)
    setActiveTab(null)
    setLoadingPath(normalizedPath)

    try {
      const file = Result.unwrap(
        await rendererIpc.chat.readLocalAttachmentFile({
          sessionId,
          path: normalizedPath,
        })
      )
      const tab = buildLightEditorTab(file)

      if (latestOpenPathRef.current === normalizedPath) {
        setActiveTab(tab)
      }
    } catch (error) {
      if (latestOpenPathRef.current !== normalizedPath) return

      const appError = AppError.from(error)
      setFileError({
        path: normalizedPath,
        message: appError.message,
      })
    } finally {
      setLoadingPath((current) => (current === normalizedPath ? null : current))
    }
  })

  useEffect(() => {
    onFileActionsChange({
      ...EmptyChatWorkspaceStageFileActions,
      onOpenWorkspacePath: openFile,
    })

    return () => {
      onFileActionsChange(EmptyChatWorkspaceStageFileActions)
    }
  }, [onFileActionsChange, openFile])

  useEffect(() => {
    const path = requestedWorkspacePath?.trim()
    if (!path) return

    void openFile(path).finally(() => onRequestedWorkspacePathConsumed?.())
  }, [onRequestedWorkspacePathConsumed, openFile, requestedWorkspacePath])

  useEffect(() => {
    onStageHasEditorTabsChange?.(hasEditorTabs)
  }, [hasEditorTabs, onStageHasEditorTabsChange])

  return (
    <div
      className={`${chatStyles.systemFileStage} ${workbenchStyles.workbenchShell} ${workbenchStyles.embeddedKernelRoot}`}
      data-workbench-theme="cool"
      data-workbench-density="compact"
    >
      <section className={`${chatStyles.systemFilePreview} ${workbenchStyles.ideMainPane}`}>
        {loadingPath ? (
          <div className={chatStyles.systemFileEmpty} aria-busy="true">
            <FileTypeIcon fileName={loadingPath} size={24} />
            <Text tone="secondary">{t('workbench.loadingFile')}</Text>
          </div>
        ) : activeTab || auxiliaryTabs.length ? (
          <EditorPanel
            chrome={SystemWorkspaceEditorChrome}
            showTopBar={false}
            workbenchTheme="light-modern"
            workbenchProject={{
              name:
                activeTab?.projectRoot || activeTab?.sourceLabel || activeTab?.path || sessionId,
              rootPath: activeTab?.projectRoot ?? '',
            }}
            workbenchEditor={{
              editorContent: '',
              openTabs: [],
              hasUnsavedChanges: false,
              selectedFilePath: null,
              selectedFile: null,
              canEditSelectedFile: false,
              projectContextIndex: EMPTY_LIGHT_EDITOR_PROJECT_CONTEXT_INDEX,
              isLoadingFile: false,
              isSavingFile: false,
            }}
            gitDecorations={EMPTY_WORKBENCH_GIT_DECORATIONS}
            selectedFileDiagnostics={[]}
            tabs={{
              onSelectOpenFile: noop,
              onCloseOpenFile: noop,
              onCloseOtherOpenFiles: noop,
              onCloseAllOpenFiles: noop,
              onCloseUnmodifiedOpenFiles: noop,
              onReorderOpenTabs: noop,
            }}
            diff={{
              diffSessionId: sessionId,
              auxiliaryTabs,
              lightTab: activeTab
                ? {
                    item: activeTab,
                    readOnly: true,
                    onClose: () => setActiveTab(null),
                    onSelect: () => onStageAuxiliaryTabsInactive?.(),
                    onContentChange: noop,
                    onSave: noop,
                  }
                : null,
            }}
            workspace={{
              onRevertSelectedFile: noop,
              onSaveSelectedFile: noop,
              onSaveAllOpenFiles: noop,
              onResolveExternalFileConflict: noop,
              onEditorContentChange: noop,
              onOpenDirectory: noop,
              onRevealSelectedFile: noop,
              onGoToDefinition: noop,
              onApplyLanguageServiceFileChanges: noop,
              packageManager: 'bun',
              onRunPackageScript: noop,
              onOpenQuickOpen: noop,
              onToggleGitTool: noop,
              onToggleProblems: noop,
              onCursorPositionChange: noop,
              onActiveProblemIdChange: noop,
            }}
          />
        ) : fileError ? (
          <div className={chatStyles.systemFileEmpty}>
            <FileTypeIcon fileName={fileError.path} size={24} />
            <Text>{t('workbench.lightOpenFailedTitle')}</Text>
            <Text tone="secondary">{fileError.message}</Text>
          </div>
        ) : (
          <div className={chatStyles.systemFileEmpty}>
            <FileIcon size={28} />
            <Text>{t('workbench.lightEmptyTitle')}</Text>
            <Text tone="secondary">{t('workbench.lightEmptyDescription')}</Text>
          </div>
        )}
      </section>
    </div>
  )
}
