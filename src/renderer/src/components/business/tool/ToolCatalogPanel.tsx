import { memo, type ReactElement } from 'react'
import { Checkbox, Disclosure, Stack } from '@/components/ui'
import styles from '@/styles/ToolCatalogPanel.module.css'

export interface ToolCatalogItem {
  id: string
  name: string
  description: string
  meta?: string
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
}

export interface ToolCatalogCategory {
  id: string
  title: string
  description?: string
  meta?: string
  tools: ToolCatalogItem[]
}

export interface ToolCatalogPanelProps {
  categories: ToolCatalogCategory[]
  stateMessage?: string
}

function ToolCatalogPanelImpl({ categories, stateMessage }: ToolCatalogPanelProps): ReactElement {
  if (stateMessage || !categories.length) {
    return <p className={styles.stateText}>{stateMessage}</p>
  }

  return (
    <Stack data-business-tool-catalog-panel gap="md">
      {categories.map((category) => (
        <Disclosure
          key={category.id}
          className={styles.categorySection}
          defaultOpen={false}
          description={category.description}
          meta={category.meta}
          showDot={false}
          title={category.title}
        >
          {category.tools.map((tool) => (
            <div key={tool.id} className={styles.toolRow}>
              <Stack className={styles.toolCopy} gap="xs">
                <p className={styles.toolName}>{tool.name}</p>
                <p className={styles.toolDescription}>{tool.description}</p>
                {!!tool.meta && <p className={styles.toolMeta}>{tool.meta}</p>}
              </Stack>

              <Checkbox
                className={styles.toolCheckbox}
                checked={tool.enabled}
                size="sm"
                onCheckedChange={tool.onEnabledChange}
              />
            </div>
          ))}
        </Disclosure>
      ))}
    </Stack>
  )
}

export const ToolCatalogPanel = memo(ToolCatalogPanelImpl)
ToolCatalogPanel.displayName = 'ToolCatalogPanel'
