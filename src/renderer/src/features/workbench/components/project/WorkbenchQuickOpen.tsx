import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { FileTypeIcon } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchProjectContextFile } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import { buildWorkbenchQuickOpenItems } from '@/features/workbench/models/layout/workbenchQuickOpenModel'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'

interface WorkbenchQuickOpenProps {
  isOpen: boolean
  files: WorkbenchProjectContextFile[]
  openTabs: WorkbenchOpenEditorTab[]
  onClose: () => void
  onOpenFile: (path: string) => void
}

export function WorkbenchQuickOpen({
  isOpen,
  files,
  openTabs,
  onClose,
  onOpenFile,
}: WorkbenchQuickOpenProps): ReactElement | null {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const shortcutModifier =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'
  const items = useMemo(
    () => buildWorkbenchQuickOpenItems({ files, openTabs, query }),
    [files, openTabs, query]
  )

  useEffect(() => {
    if (!isOpen) {
      return
    }

    setQuery('')
    setActiveIndex(0)
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [isOpen])

  useEffect(() => {
    if (activeIndex >= items.length) {
      setActiveIndex(Math.max(0, items.length - 1))
    }
  }, [activeIndex, items.length])

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLButtonElement>(
      `[data-quick-open-index="${activeIndex}"]`
    )
    row?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  if (!isOpen) {
    return null
  }

  function selectItem(path: string): void {
    onClose()
    onOpenFile(path)
  }

  return (
    <div className={styles.quickOpenOverlay} onMouseDown={onClose}>
      <section
        className={styles.quickOpenDialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('workbench.quickOpenTitle')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className={styles.quickOpenHeader}>
          <div>
            <p>{t('workbench.quickOpenTitle')}</p>
            <span>{t('workbench.globalSearchFiles')}</span>
          </div>
          <kbd>{shortcutModifier} P</kbd>
        </header>
        <div className={styles.quickOpenInputRow}>
          <MagnifyingGlassIcon size={16} />
          <input
            ref={inputRef}
            className={styles.quickOpenInput}
            value={query}
            placeholder={t('workbench.quickOpenPlaceholder')}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
                return
              }

              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActiveIndex((index) => (items.length ? (index + 1) % items.length : 0))
                return
              }

              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActiveIndex((index) =>
                  items.length ? (index + items.length - 1) % items.length : 0
                )
                return
              }

              if (event.key === 'Home') {
                event.preventDefault()
                setActiveIndex(0)
                return
              }

              if (event.key === 'End') {
                event.preventDefault()
                setActiveIndex(Math.max(0, items.length - 1))
                return
              }

              if (event.key === 'Enter') {
                event.preventDefault()
                const item = items[activeIndex]
                if (item) {
                  selectItem(item.path)
                }
              }
            }}
          />
        </div>

        <div ref={listRef} className={styles.quickOpenList} role="listbox">
          {items.length ? (
            items.map((item, index) => (
              <button
                key={item.path}
                type="button"
                className={styles.quickOpenItem}
                data-active={index === activeIndex ? 'true' : 'false'}
                data-open={item.isOpen ? 'true' : 'false'}
                data-quick-open-index={index}
                role="option"
                aria-selected={index === activeIndex}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectItem(item.path)}
              >
                <span className={styles.treeFileIcon}>
                  <FileTypeIcon fileName={item.name} size={15} />
                </span>
                <span className={styles.quickOpenItemCopy}>
                  <span className={styles.quickOpenItemName}>{item.name}</span>
                  <span className={styles.quickOpenItemPath}>{item.path}</span>
                </span>
                <span className={styles.quickOpenItemMeta}>
                  {item.isOpen ? t('workbench.quickOpenAlreadyOpen') : item.language}
                </span>
              </button>
            ))
          ) : (
            <p className={styles.quickOpenEmpty}>{t('workbench.quickOpenEmpty')}</p>
          )}
        </div>
      </section>
    </div>
  )
}
