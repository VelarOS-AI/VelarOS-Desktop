import { memo, type ReactElement } from 'react'
import { Button } from '@/components/ui'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/business/system/ProjectDiscoveryRootsPanel.module.css'

export interface ProjectDiscoveryRootItem {
  path: string
}

export interface ProjectDiscoveryFeedback {
  tone: 'success' | 'error' | 'info'
  message: string
}

export interface ProjectDiscoveryRootsPanelProps {
  title: string
  description: string
  addLabel: string
  roots: ProjectDiscoveryRootItem[]
  removeLabel: string
  addDisabled?: boolean
  feedback?: ProjectDiscoveryFeedback | null
  onAddRoot: () => void
  onRemoveRoot: (path: string) => void
}

const cx = StyleUtils.bindCx(styles)

function ProjectDiscoveryRootsPanelImpl({
  title,
  description,
  addLabel,
  roots,
  removeLabel,
  addDisabled = false,
  feedback,
  onAddRoot,
  onRemoveRoot,
}: ProjectDiscoveryRootsPanelProps): ReactElement {
  return (
    <div data-business-project-discovery-roots-panel className={styles.root}>
      <div className={styles.header}>
        <div className={styles.meta}>
          <p className={styles.title}>{title}</p>
          <p className={styles.description}>{description}</p>
        </div>

        <div className={styles.control}>
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={addDisabled}
            onClick={onAddRoot}
          >
            {addLabel}
          </Button>
        </div>
      </div>

      {!!roots.length && (
        <div className={styles.list}>
          {roots.map((root) => (
            <div key={root.path} className={styles.item}>
              <div className={styles.path} title={root.path}>
                {root.path}
              </div>
              <div className={styles.actions}>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => onRemoveRoot(root.path)}
                >
                  {removeLabel}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!!feedback && (
        <div
          className={cx(
            'feedback',
            feedback.tone === 'error' && 'feedbackError',
            feedback.tone === 'success' && 'feedbackSuccess',
            feedback.tone === 'info' && 'feedbackInfo'
          )}
        >
          {feedback.message}
        </div>
      )}
    </div>
  )
}

export const ProjectDiscoveryRootsPanel = memo(ProjectDiscoveryRootsPanelImpl)
ProjectDiscoveryRootsPanel.displayName = 'ProjectDiscoveryRootsPanel'
