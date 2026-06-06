import { Button } from '@velaros/ui/primitives/buttons/Button'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'

import { useTimerScope } from '@hooks/generic'
import { buildQuickOpenItems } from '@/features/workbench/models/layout/workbenchQuickOpenModel'
import type { WorkbenchProjectContextFile } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface QuickOpenProps {
  isOpen: boolean
  files: WorkbenchProjectContextFile[]
  openTabs: WorkbenchOpenEditorTab[]
  onClose: () => void
  onOpenFile: (path: string) => void
}

export function QuickOpen({
  isOpen,
  files,
  openTabs,
  onClose,
  onOpenFile,
}: QuickOpenProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const timers = useTimerScope('QuickOpen')
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const shortcutModifier = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl'
  const items = useMemo(
    () => buildQuickOpenItems({ files, openTabs, query }),
    [files, openTabs, query]
  )

  useEffect(() => {
    if (!isOpen) return

    setQuery('')
    setActiveIndex(0)
    const frame = timers.nextFrame(() => inputRef.current?.focus(), {
      label: 'workbench.quickOpen.focus',
    })
    return () => {
      frame.cancel()
    }
  }, [isOpen, timers])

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

  if (!isOpen) return null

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
            <Title level={5}>{t('workbench.quickOpenTitle')}</Title>
            <Text tone="caption" truncate>
              {t('workbench.globalSearchFiles')}
            </Text>
          </div>
          <kbd>{shortcutModifier} P</kbd>
        </header>
        <div className={styles.quickOpenInputRow}>
          <MagnifyingGlassIcon size={16} />
          <Input
            ref={inputRef}
            variant="ghost"
            size="sm"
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
              <Button
                key={item.path}
                variant="ghost"
                size="block"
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
                  <Text truncate className={styles.quickOpenItemName}>
                    {item.name}
                  </Text>
                  <Text truncate tone="caption" className={styles.quickOpenItemPath}>
                    {item.path}
                  </Text>
                </span>
                <Text truncate tone="caption" className={styles.quickOpenItemMeta}>
                  {item.isOpen ? t('workbench.quickOpenAlreadyOpen') : item.language}
                </Text>
              </Button>
            ))
          ) : (
            <Paragraph tone="muted" spacing="none" className={styles.quickOpenEmpty}>
              {t('workbench.quickOpenEmpty')}
            </Paragraph>
          )}
        </div>
      </section>
    </div>
  )
}
