import { type ReactElement, useState } from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import type { useExecutionResources } from '@/features/people/useExecutionResources'
import { useI18n } from '@/i18n/core/I18nContext'
import { fileNameOfPath } from '@/features/codeViewer/codeViewerPaths'
import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

export default function ChatProjectPicker({
  resources,
}: {
  resources: ReturnType<typeof useExecutionResources>
}): ReactElement {
  const { t, locale } = useI18n()
  const [query, setQuery] = useState('')
  const projects = resources.overview?.projectRoots ?? []
  const activeProject = projects.find((project) => project.active) ?? projects[0]
  const search = query.trim().toLocaleLowerCase(locale)
  const boundProjectPaths = new Set(projects.map((project) => project.path))
  const recentProjects = resources.recentProjects.filter((path) =>
    path.toLocaleLowerCase(locale).includes(search)
  )

  const chooseProject = async (select: () => Promise<boolean>): Promise<void> => {
    if (!(await select())) return
    setQuery('')
    await resources.loadRecentProjects()
  }

  return (
    <>
      <Input
        size="sm"
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('workbench.searchProjects')}
        aria-label={t('workbench.searchProjects')}
      />
      <section className={styles.projectSection} role="group" aria-label={t('workbench.projects')}>
        <header className={styles.projectSectionHeader}>
          <h3>{t('workbench.projects')}</h3>
          <Button
            size="sm"
            variant="ghost"
            className={styles.directoryButton}
            title={t('workbench.chooseDirectory')}
            disabled={resources.busy}
            onClick={() => void chooseProject(resources.addProject)}
          >
            <PlusIcon size={15} />
            {t('workbench.addProject')}
          </Button>
        </header>
        <div className={styles.resourceList}>
          {projects.map((project) => (
            <div key={project.path} className={styles.projectRow}>
              <button
                type="button"
                className={styles.resourceRow}
                title={project.path}
                aria-label={t('workbench.selectProject', { name: fileNameOfPath(project.path) })}
                aria-pressed={project === activeProject}
                disabled={resources.busy}
                onClick={() => void chooseProject(() => resources.selectProject(project.path))}
              >
                {project === activeProject ? (
                  <FolderOpenIcon size={18} weight="fill" />
                ) : (
                  <FolderSimpleIcon size={18} />
                )}
                <span className={styles.resourceText}>
                  <strong>{fileNameOfPath(project.path)}</strong>
                </span>
              </button>
              <IconButton
                size="icon-sm"
                variant="ghost"
                hoverBackground={false}
                className={styles.removeProjectButton}
                label={t('workbench.removeProject')}
                title={t('workbench.removeProject')}
                disabled={resources.busy}
                onClick={() => void resources.removeProject(project.path)}
              >
                <XIcon size={14} />
              </IconButton>
            </div>
          ))}
          {!projects.length && !resources.loading && !resources.error && (
            <p className={styles.resourceNote}>{t('workbench.noBoundProjects')}</p>
          )}
          {resources.error && (
            <p className={styles.resourceNote} role="alert">
              {translateAppErrorMessage(locale, resources.error)}
            </p>
          )}
        </div>
      </section>
      <section
        className={styles.projectSection}
        role="group"
        aria-label={t('workbench.recentProjects')}
      >
        <header className={styles.projectSectionHeader}>
          <h3>{t('workbench.recentProjects')}</h3>
        </header>
        <div className={styles.resourceList}>
          {recentProjects.map((path) => {
            const bound = boundProjectPaths.has(path)
            return (
              <button
                type="button"
                key={path}
                className={styles.resourceRow}
                title={path}
                disabled={resources.busy}
                onClick={() => void chooseProject(() => resources.selectProject(path))}
              >
                <FolderSimpleIcon size={18} />
                <span className={styles.resourceText}>
                  <strong>{fileNameOfPath(path)}</strong>
                  <small>{path}</small>
                </span>
                {bound && <span className={styles.recentBoundLabel}>{t('workbench.bound')}</span>}
              </button>
            )
          })}
          {!recentProjects.length && (
            <p className={styles.resourceNote}>
              {t(
                resources.busy
                  ? 'common.loading'
                  : search
                    ? 'workbench.noMatchingProjects'
                    : 'workbench.noRecentProjects'
              )}
            </p>
          )}
        </div>
      </section>
    </>
  )
}
