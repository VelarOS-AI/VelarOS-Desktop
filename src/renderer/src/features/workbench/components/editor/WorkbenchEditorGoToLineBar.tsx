import type { ReactElement } from 'react'
import { HashIcon, XIcon } from '@phosphor-icons/react'
import { Button, Input } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchEditorGoToLineTarget } from '@/features/workbench/models/editor/workbenchEditorModel'

interface WorkbenchEditorGoToLineBarProps {
  goToLineInput: string
  editorLineCount: number
  goToLineTarget: WorkbenchEditorGoToLineTarget | null
  onGoToLineInputChange: (input: string) => void
  onSubmit: () => void
  onClose: () => void
}

export function WorkbenchEditorGoToLineBar({
  goToLineInput,
  editorLineCount,
  goToLineTarget,
  onGoToLineInputChange,
  onSubmit,
  onClose,
}: WorkbenchEditorGoToLineBarProps): ReactElement {
  const { t } = useI18n()

  return (
    <form
      className={styles.editorFindBar}
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <HashIcon size={14} />
      <Input
        size="sm"
        variant="ghost"
        value={goToLineInput}
        autoFocus
        placeholder={t('workbench.goToLinePlaceholder')}
        onChange={(event) => onGoToLineInputChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }}
      />
      <span className={styles.editorFindMeta}>
        {t('workbench.lineCount', { count: editorLineCount })}
      </span>
      <Button type="submit" variant="ghost" size="sm" disabled={!goToLineTarget}>
        {t('workbench.goToLineSubmit')}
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
