import type { ReactElement } from 'react'
import { CaretDownIcon, CaretUpIcon, MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react'
import { Button, Input } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchEditorFindMatch } from '@/features/workbench/models/editor/workbenchEditorModel'

interface WorkbenchEditorFindBarProps {
  findQuery: string
  findMatches: WorkbenchEditorFindMatch[]
  activeFindIndex: number
  hasActiveFindSelection: boolean
  onFindQueryChange: (query: string) => void
  onClose: () => void
  onSelectMatch: (index: number) => void
}

export function WorkbenchEditorFindBar({
  findQuery,
  findMatches,
  activeFindIndex,
  hasActiveFindSelection,
  onFindQueryChange,
  onClose,
  onSelectMatch,
}: WorkbenchEditorFindBarProps): ReactElement {
  const { t } = useI18n()

  return (
    <form
      className={styles.editorFindBar}
      onSubmit={(event) => {
        event.preventDefault()
        onSelectMatch(activeFindIndex)
      }}
    >
      <MagnifyingGlassIcon size={14} />
      <Input
        size="sm"
        variant="ghost"
        value={findQuery}
        autoFocus
        placeholder={t('workbench.findInFile')}
        onChange={(event) => onFindQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }}
      />
      <span className={styles.editorFindMeta}>
        {findQuery
          ? findMatches.length
            ? t('workbench.findMatchCount', {
                current: Math.min(activeFindIndex + 1, findMatches.length),
                total: findMatches.length,
              })
            : t('workbench.findNoMatches')
          : ''}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={t('workbench.findPrevious')}
        aria-label={t('workbench.findPrevious')}
        disabled={!findMatches.length}
        onClick={() => onSelectMatch(hasActiveFindSelection ? activeFindIndex - 1 : 0)}
      >
        <CaretUpIcon size={14} />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={t('workbench.findNext')}
        aria-label={t('workbench.findNext')}
        disabled={!findMatches.length}
        onClick={() => onSelectMatch(hasActiveFindSelection ? activeFindIndex + 1 : 0)}
      >
        <CaretDownIcon size={14} />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={t('common.cancel')}
        aria-label={t('common.cancel')}
        onClick={onClose}
      >
        <XIcon size={14} />
      </Button>
    </form>
  )
}
