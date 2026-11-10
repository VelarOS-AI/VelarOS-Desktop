import { type ReactElement, useMemo, useState } from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import { isBlank, Log } from '@velaros-ai/velaros/core'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceDescriptor } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { buildRecentProjectOptions } from './recentProjectOptions'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

const projectDescriptor = getWorkspaceSpaceDescriptor(WorkspaceSpaceKind.Project)
const log = Log.tag('project-workspace-setup-placeholder')

interface ProjectWorkspaceSetupPlaceholderProps {
  onCreateFolder: (name: string) => Promise<void>
  onOpenFolder: () => Promise<void>
  onOpenRecentProject: (path: string) => Promise<void>
}

export function ProjectWorkspaceSetupPlaceholder({
  onCreateFolder,
  onOpenFolder,
  onOpenRecentProject,
}: ProjectWorkspaceSetupPlaceholderProps): ReactElement {
  const { t, locale } = useI18n()
  const { folderGroups, archivedFolderGroups } = useChatSessionList()
  const recentProjects = useMemo(
    () =>
      buildRecentProjectOptions(
        [...folderGroups, ...archivedFolderGroups].flatMap((group) => [
          ...group.members,
          ...group.archivedMembers.map(({ member }) => member),
        ])
      ),
    [folderGroups, archivedFolderGroups]
  )
  const [openingAction, setOpeningAction] = useState<Nullable<'create' | 'open' | 'recent'>>(null)
  const [actionError, setActionError] = useState<Nullable<string>>(null)
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [projectName, setProjectName] = useState('')

  const runFolderAction = async (
    action: 'create' | 'open' | 'recent',
    runner: () => Promise<void>
  ): Promise<boolean> => {
    if (openingAction) return false
    setOpeningAction(action)
    setActionError(null)
    try {
      await runner()
      return true
    } catch (error) {
      log.warn('项目工作区目录操作失败', { action, error })
      setActionError(translateAppErrorMessage(locale, error) || t('workspace.operationFailed'))
      return false
    } finally {
      setOpeningAction(null)
    }
  }

  const createFolder = async (): Promise<void> => {
    const normalizedName = projectName.trim()
    if (!normalizedName) return
    const created = await runFolderAction('create', () => onCreateFolder(normalizedName))
    if (created) setCreateDialogOpen(false)
  }

  return (
    <>
      <main className={styles.root}>
        <section className={styles.launcher} aria-labelledby="project-workspace-setup-title">
          <header className={styles.intro}>
            <span className={styles.eyebrow}>{t(projectDescriptor.labelKey)}</span>
            <h1 id="project-workspace-setup-title" className={styles.title}>
              {t(projectDescriptor.startTitleKey)}
            </h1>
            <p className={styles.description}>{t(projectDescriptor.hintKey)}</p>
          </header>

          <div className={styles.workspaceList} data-tour-id="project-setup-folder-actions">
            <button
              type="button"
              className={styles.workspaceButton}
              data-launching={openingAction === 'open'}
              aria-busy={openingAction === 'open'}
              disabled={!!openingAction}
              onClick={() => {
                void runFolderAction('open', onOpenFolder)
              }}
            >
              <span className={styles.workspaceIcon} aria-hidden="true">
                <FolderOpenIcon size={17} />
              </span>
              <span className={styles.workspaceCopy}>
                <span className={styles.workspaceTitle}>{t('workspace.openProject')}</span>
              </span>
              <span className={styles.workspaceArrow} aria-hidden="true">
                {openingAction === 'open' && (
                  <SpinnerGapIcon size={15} className={styles.spinner} />
                )}
              </span>
            </button>

            <button
              type="button"
              className={`${styles.workspaceButton} ${styles.workspaceButtonSecondary}`}
              disabled={!!openingAction}
              onClick={() => {
                setActionError(null)
                setProjectName(t('workspace.newProjectPlaceholder'))
                setCreateDialogOpen(true)
              }}
            >
              <span className={styles.workspaceIcon} aria-hidden="true">
                <PlusIcon size={17} />
              </span>
              <span className={styles.workspaceCopy}>
                <span className={styles.workspaceTitle}>{t('workspace.createProject')}</span>
              </span>
            </button>
            {recentProjects.length > 0 && (
              <section className={styles.recentProjects} aria-label={t('workspace.recentProjects')}>
                <h2 className={styles.recentProjectsTitle}>{t('workspace.recentProjects')}</h2>
                {recentProjects.map((project) => (
                  <button
                    key={project.path}
                    type="button"
                    className={styles.workspaceButton}
                    disabled={!!openingAction}
                    title={project.path}
                    onClick={() =>
                      void runFolderAction('recent', () => onOpenRecentProject(project.path))
                    }
                  >
                    <span className={styles.workspaceIcon} aria-hidden="true">
                      <FolderOpenIcon size={17} />
                    </span>
                    <span className={styles.workspaceCopy}>
                      <span className={styles.workspaceTitle}>{project.name}</span>
                      <span className={styles.recentProjectPath}>{project.path}</span>
                    </span>
                  </button>
                ))}
              </section>
            )}
          </div>

          {!!actionError && !createDialogOpen && (
            <p className={styles.error} role="status">
              {actionError}
            </p>
          )}
        </section>
      </main>

      <Dialog
        open={createDialogOpen}
        onOpenChange={(open) => {
          if (openingAction === 'create') return
          setCreateDialogOpen(open)
          if (!open) setActionError(null)
        }}
      >
        <DialogContent className={styles.projectNameDialog} showClose={!openingAction}>
          <DialogTitle>{t('workspace.projectNameDialogTitle')}</DialogTitle>

          <div className={styles.projectNameForm}>
            <Input
              id="project-workspace-name"
              autoFocus
              value={projectName}
              disabled={openingAction === 'create'}
              aria-label={t('workspace.projectNameDialogTitle')}
              aria-invalid={!!actionError}
              onChange={(event) => {
                setProjectName(event.target.value)
                setActionError(null)
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== 'Enter' ||
                  event.nativeEvent.isComposing ||
                  event.nativeEvent.keyCode === 229 ||
                  isBlank(projectName.trim())
                )
                  return
                event.preventDefault()
                void createFolder()
              }}
            />
            <p className={styles.projectNameHint} data-error={!!actionError} role="status">
              {actionError ?? t('workspace.projectCreateLocationHint')}
            </p>
          </div>

          <DialogFooter className={styles.projectNameFooter}>
            <Button
              variant="outline"
              disabled={openingAction === 'create'}
              onClick={() => setCreateDialogOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              disabled={isBlank(projectName.trim()) || openingAction === 'create'}
              onClick={() => {
                void createFolder()
              }}
            >
              {openingAction === 'create' ? t('common.loading') : t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
