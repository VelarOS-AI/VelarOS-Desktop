import { Fragment, type ReactElement } from 'react'
import { CaretRightIcon, FolderIcon, FolderOpenIcon } from '@phosphor-icons/react'
import { Button, FileTypeIcon } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchPathBreadcrumbItem } from '@/features/workbench/models/files/workbenchPathModel'

interface WorkbenchEditorBreadcrumbBarProps {
  selectedFilePath: string | null
  breadcrumbItems: WorkbenchPathBreadcrumbItem[]
  onSelectOpenFile: (path: string) => void
  onOpenDirectory: (path: string) => void
  onRevealSelectedFile: () => void
}

export function WorkbenchEditorBreadcrumbBar({
  selectedFilePath,
  breadcrumbItems,
  onSelectOpenFile,
  onOpenDirectory,
  onRevealSelectedFile,
}: WorkbenchEditorBreadcrumbBarProps): ReactElement | null {
  const { t } = useI18n()

  if (!selectedFilePath) {
    return null
  }

  return (
    <nav className={styles.editorBreadcrumbBar} aria-label={t('workbench.editorBreadcrumbs')}>
      <div className={styles.editorBreadcrumbTrail}>
        {breadcrumbItems.map((item, index) => (
          <Fragment key={item.id}>
            {index ? (
              <CaretRightIcon className={styles.editorBreadcrumbSeparator} size={11} />
            ) : null}
            <button
              type="button"
              className={styles.editorBreadcrumbItem}
              data-kind={item.kind}
              title={item.path}
              onClick={() => {
                if (item.kind === 'file') {
                  onSelectOpenFile(item.path)
                  return
                }

                onOpenDirectory(item.path)
              }}
            >
              {item.kind === 'file' ? (
                <FileTypeIcon fileName={item.label} size={13} />
              ) : item.kind === 'root' ? (
                <FolderOpenIcon size={13} weight="duotone" />
              ) : (
                <FolderIcon size={13} weight="duotone" />
              )}
              <span>{item.label}</span>
            </button>
          </Fragment>
        ))}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={t('workbench.revealInFiles')}
        aria-label={t('workbench.revealInFiles')}
        onClick={onRevealSelectedFile}
      >
        <FolderOpenIcon size={14} />
      </Button>
    </nav>
  )
}
