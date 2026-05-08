import type { ReactElement } from 'react'
import { FolderIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

interface WorkbenchProjectManagerProps {
  projects: WorkbenchProject[]
  isPicking: boolean
  onAddProject: () => void
  onOpenProject: (project: WorkbenchProject) => void
  onRemoveProject: (projectId: string) => void
}

export function WorkbenchProjectManager({
  projects,
  isPicking,
  onAddProject,
  onOpenProject,
  onRemoveProject,
}: WorkbenchProjectManagerProps): ReactElement {
  const { t } = useI18n()

  return (
    <main className={styles.root}>
      <div className={styles.managerShell}>
        <header className={styles.managerHeader}>
          <div>
            <p className={styles.pageTitle}>{t('workbench.title')}</p>
            <p className={styles.pageSubtitle}>{t('workbench.managerSubtitle')}</p>
          </div>
          <Button type="button" onClick={onAddProject} disabled={isPicking}>
            <PlusIcon size={16} />
            {isPicking ? t('workbench.addingProject') : t('workbench.addProject')}
          </Button>
        </header>

        <section className={styles.projectGrid}>
          {projects.length ? (
            projects.map((project) => (
              <article key={project.id} className={styles.projectCard}>
                <button
                  type="button"
                  className={styles.projectMain}
                  onClick={() => onOpenProject(project)}
                >
                  <span className={styles.projectIcon}>
                    <FolderIcon size={18} />
                  </span>
                  <span className={styles.projectCopy}>
                    <span className={styles.projectName}>{project.name}</span>
                    <span className={styles.projectPath}>{project.rootPath}</span>
                  </span>
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => onRemoveProject(project.id)}
                  title={t('workbench.removeProject')}
                >
                  <TrashIcon size={15} />
                </Button>
              </article>
            ))
          ) : (
            <div className={styles.emptyManager}>
              <p className={styles.emptyTitle}>{t('workbench.emptyTitle')}</p>
              <p className={styles.emptyDescription}>{t('workbench.emptyDescription')}</p>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
