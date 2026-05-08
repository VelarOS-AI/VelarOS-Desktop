import type { MouseEvent, ReactElement } from 'react'
import { FolderIcon } from '@phosphor-icons/react'
import type { WorkbenchDirectoryEntry, WorkbenchSearchEntriesResult } from '@shared/types'
import { FileTypeIcon } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchContentSearchMatch } from '@/features/workbench/models/files/workbenchContentSearchModel'
import type { WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'

const cx = StyleUtils.bindCx(styles)

interface WorkbenchFileSearchResultsProps {
  activeSearchResultId: string | null
  contentSearchMatches: WorkbenchContentSearchMatch[]
  gitDecorations: WorkbenchGitDecorationMap
  isIndexingProject: boolean
  isSearchingEntries: boolean
  searchEntries: WorkbenchDirectoryEntry[]
  searchResult: WorkbenchSearchEntriesResult | null
  selectedEntryPath: string | null
  onActivateSearchResult: (index: number) => void
  onContextMenuEntry: (entry: WorkbenchDirectoryEntry, event: MouseEvent) => void
  onOpenContentSearchMatch: (match: WorkbenchContentSearchMatch) => void
  onOpenSearchEntry: (entry: WorkbenchDirectoryEntry) => void
}

export function WorkbenchFileSearchResults({
  activeSearchResultId,
  contentSearchMatches,
  gitDecorations,
  isIndexingProject,
  isSearchingEntries,
  searchEntries,
  searchResult,
  selectedEntryPath,
  onActivateSearchResult,
  onContextMenuEntry,
  onOpenContentSearchMatch,
  onOpenSearchEntry,
}: WorkbenchFileSearchResultsProps): ReactElement {
  const { t } = useI18n()

  return (
    <>
      {searchEntries.length ? (
        <section className={styles.searchSection}>
          <p className={styles.searchSectionTitle}>
            {t('workbench.searchPathResults')}
            <span>{searchEntries.length}</span>
          </p>
          <ul className={styles.searchResultList}>
            {searchEntries.map((entry, index) => {
              const decoration = gitDecorations.get(entry.path)
              const resultId = `entry:${entry.path}`

              return (
                <li key={entry.path}>
                  <button
                    type="button"
                    className={cx(
                      'searchResultRow',
                      activeSearchResultId === resultId && 'searchResultRowActive',
                      selectedEntryPath === entry.path && 'searchResultRowSelected'
                    )}
                    data-search-result-id={resultId}
                    onClick={() => onOpenSearchEntry(entry)}
                    onMouseEnter={() => onActivateSearchResult(index)}
                    onContextMenu={(event) => onContextMenuEntry(entry, event)}
                  >
                    {entry.type === 'directory' ? (
                      <span className={styles.treeFolderIcon}>
                        <FolderIcon size={15} weight="duotone" />
                      </span>
                    ) : (
                      <span className={styles.treeFileIcon}>
                        <FileTypeIcon fileName={entry.name} size={15} />
                      </span>
                    )}
                    <span className={styles.searchResultCopy}>
                      <span
                        className={styles.searchResultName}
                        data-git-tone={entry.type === 'file' ? decoration?.tone : undefined}
                      >
                        {entry.name}
                      </span>
                      <span className={styles.searchResultPath}>{entry.path}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      {contentSearchMatches.length ? (
        <section className={styles.searchSection}>
          <p className={styles.searchSectionTitle}>
            {t('workbench.searchContentResults')}
            <span>{contentSearchMatches.length}</span>
          </p>
          <ul className={styles.searchResultList}>
            {contentSearchMatches.map((match, index) => {
              const resultId = `content:${match.id}`

              return (
                <li key={match.id}>
                  <button
                    type="button"
                    className={cx(
                      'searchResultRow',
                      activeSearchResultId === resultId && 'searchResultRowActive',
                      selectedEntryPath === match.path && 'searchResultRowSelected'
                    )}
                    data-search-result-id={resultId}
                    onClick={() => onOpenContentSearchMatch(match)}
                    onMouseEnter={() => onActivateSearchResult(searchEntries.length + index)}
                  >
                    <span className={styles.treeFileIcon}>
                      <FileTypeIcon fileName={match.fileName} size={15} />
                    </span>
                    <span className={styles.searchResultCopy}>
                      <span
                        className={styles.searchResultName}
                        data-git-tone={gitDecorations.get(match.path)?.tone}
                      >
                        {match.fileName}
                      </span>
                      <span className={styles.searchResultPath}>
                        {match.path}:{match.line}
                      </span>
                      <span className={styles.searchContentExcerpt}>{match.excerpt}</span>
                    </span>
                    {match.isOpen ? (
                      <span className={styles.searchContentBadge}>
                        {t('workbench.quickOpenAlreadyOpen')}
                      </span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      {!searchEntries.length && !contentSearchMatches.length ? (
        <p className={styles.panelEmpty}>
          {isSearchingEntries ? t('workbench.searching') : t('workbench.noSearchResults')}
        </p>
      ) : null}
      {isIndexingProject ? (
        <p className={styles.panelHint}>{t('workbench.searchContentIndexing')}</p>
      ) : null}
      {searchResult?.truncated ? (
        <p className={styles.panelHint}>{t('workbench.searchTruncated')}</p>
      ) : null}
    </>
  )
}
