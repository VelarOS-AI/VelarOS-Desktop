import { type ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Title } from '@velaros/ui/primitives/display/Title'

import { normalizeWorkspaceRootPath } from '@utils/memory'
import type { MemoryPageStats } from '@/features/memory/models/memoryPageStats'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/memory/MemoryPage.module.css'

export function MemoryScopePanel({
  stats,
  selectedWorkspaceRoot,
  onSelectScope,
}: {
  stats: MemoryPageStats
  selectedWorkspaceRoot: Nullable<string>
  onSelectScope: (workspaceRoot: Nullable<string>) => void
}): ReactElement {
  const { t } = useI18n()
  const selectedScope = normalizeWorkspaceRootPath(selectedWorkspaceRoot)

  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <Title level={4} className={styles.panelTitle}>
            {t('memoryPage.projectScopes')}
          </Title>
          <p className={styles.panelMeta}>
            {t('memoryPage.taskScopeCount', { count: stats.taskScopeCount })}
          </p>
          <p className={styles.panelHint}>{t('memoryPage.workspaceScopesHintShort')}</p>
        </div>
        {selectedWorkspaceRoot ? (
          <Button size="sm" variant="ghost" onClick={() => onSelectScope(null)}>
            {t('memoryPage.allProjects')}
          </Button>
        ) : null}
      </div>
      <div className={styles.scopeList}>
        {!stats.projectScopes.isEmpty ? (
          stats.projectScopes.map((scope) => (
            <button
              key={scope.id}
              type="button"
              className={styles.scopeRow}
              title={scope.id}
              data-active={
                selectedScope === normalizeWorkspaceRootPath(scope.id) ? 'true' : 'false'
              }
              onClick={() => onSelectScope(scope.id)}
            >
              <span className={styles.scopeName}>{scope.label}</span>
              <Badge variant="outline">{scope.count}</Badge>
            </button>
          ))
        ) : (
          <p className={styles.emptyPanelText}>{t('memoryPage.noProjectScopes')}</p>
        )}
      </div>
    </section>
  )
}
