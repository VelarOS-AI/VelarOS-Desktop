import { memo, type ReactElement } from 'react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'

import styles from '../../../styles/components/business/system/ProjectDiscoveryRootsPanel.module.css'

export interface ProjectDiscoveryRootItem {
  path: string
}

interface ProjectDiscoveryRootsPanelProps {
  title: string
  description: string
  addLabel: string
  roots: ProjectDiscoveryRootItem[]
  removeLabel: string
  addDisabled?: boolean
  onAddRoot: () => void
  onRemoveRoot: (path: string) => void
}

function ProjectDiscoveryRootsPanelImpl({
  title,
  description,
  addLabel,
  roots,
  removeLabel,
  addDisabled = false,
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
          <Button variant="outline" size="sm" disabled={addDisabled} onClick={onAddRoot}>
            {addLabel}
          </Button>
        </div>
      </div>

      {!!roots.length && (
        <div className={styles.tags}>
          {roots.map((root) => (
            <Tag
              key={root.path}
              variant="info"
              className={styles.tag}
              title={root.path}
              closable
              closeLabel={removeLabel}
              onClose={() => {
                onRemoveRoot(root.path)
              }}
            >
              {root.path}
            </Tag>
          ))}
        </div>
      )}
    </div>
  )
}

export const ProjectDiscoveryRootsPanel = memo(ProjectDiscoveryRootsPanelImpl)
ProjectDiscoveryRootsPanel.displayName = 'ProjectDiscoveryRootsPanel'
