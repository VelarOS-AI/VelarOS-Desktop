import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { FolderIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface ProjectManagerProps {
  projects: WorkbenchProject[]
  isPicking: boolean
  onAddProject: () => void
  onOpenProject: (project: WorkbenchProject) => void
  onRemoveProject: (projectId: string) => void
}

export function ProjectManager({
  projects,
  isPicking,
  onAddProject,
  onOpenProject,
  onRemoveProject,
}: ProjectManagerProps): ReactElement {
  const { t } = useI18n()

  return (
    <main className={styles.root}>
      <div className={styles.managerShell}>
        <header className={styles.managerHeader}>
          <div>
            <Title level={3} className={styles.pageTitle}>
              {t('workbench.title')}
            </Title>
            <Paragraph tone="secondary" spacing="none" className={styles.pageSubtitle}>
              {t('workbench.managerSubtitle')}
            </Paragraph>
          </div>
          <Button onClick={onAddProject} disabled={isPicking}>
            <PlusIcon size={16} />
            {isPicking ? t('workbench.addingProject') : t('workbench.addProject')}
          </Button>
        </header>

        <section
          className={
            projects.length
              ? styles.projectGrid
              : `${styles.projectGrid} ${styles.projectGridEmpty}`
          }
        >
          {projects.length ? (
            projects.map((project) => (
              <article key={project.id} className={styles.projectCard}>
                <Button
                  variant="ghost"
                  size="block"
                  className={styles.projectMain}
                  onClick={() => onOpenProject(project)}
                >
                  <span className={styles.projectIcon}>
                    <FolderIcon size={18} />
                  </span>
                  <span className={styles.projectCopy}>
                    <Text truncate className={styles.projectName}>
                      {project.name}
                    </Text>
                    <Text truncate tone="caption" className={styles.projectPath}>
                      {project.rootPath}
                    </Text>
                  </span>
                </Button>
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  label={t('workbench.removeProject')}
                  title={t('workbench.removeProject')}
                  onClick={() => onRemoveProject(project.id)}
                >
                  <TrashIcon size={15} />
                </IconButton>
              </article>
            ))
          ) : (
            <div className={`${styles.emptyManager} ${styles.projectEmptyManager}`}>
              <span className={styles.emptyStateIcon} aria-hidden="true">
                <FolderIcon size={40} weight="duotone" />
              </span>
              <Paragraph spacing="none" className={styles.emptyTitle}>
                {t('workbench.emptyTitle')}
              </Paragraph>
              <Paragraph tone="secondary" spacing="none" className={styles.emptyDescription}>
                {t('workbench.emptyDescription')}
              </Paragraph>
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
