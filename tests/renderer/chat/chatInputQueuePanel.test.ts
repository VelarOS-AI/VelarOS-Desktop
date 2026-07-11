import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const QueuePanelPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/composer/ChatInputQueuePanel.tsx'
)
const ChatInputCssPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/composer/ChatInput.module.css'
)

describe('chat input guidance queue', () => {
  test('uses the compact drag-content-actions row layout', () => {
    const source = readFileSync(QueuePanelPath, 'utf8')
    const dragHandleIndex = source.indexOf('className={styles.queueDragHandle}')
    const contentIndex = source.indexOf('className={styles.queueItemMain}')
    const actionsIndex = source.indexOf('className={styles.queueActions}')

    expect(dragHandleIndex).toBeGreaterThan(-1)
    expect(dragHandleIndex).toBeLessThan(contentIndex)
    expect(contentIndex).toBeLessThan(actionsIndex)
    expect(source).toContain('<DotsSixVerticalIcon size={14} weight="bold" />')
    expect(source).not.toContain('className={styles.queueHeader}')
    expect(source).not.toContain('className={styles.queueStatus}')
  })

  test('keeps one-line content and only guidance, edit, and delete row actions', () => {
    const source = readFileSync(QueuePanelPath, 'utf8')
    const css = readFileSync(ChatInputCssPath, 'utf8')
    const textBlock = css.match(/\.queueText\s*\{[^}]+\}/u)?.[0] ?? ''

    expect(textBlock).toContain('truncate')
    expect(source).toContain("title={t('chat.composerQueueGuideNow')}")
    expect(source).toContain('<ArrowUpIcon size={13} weight="bold" />')
    expect(source).toContain("title={t('chat.composerQueueEdit')}")
    expect(source).toContain('onClick={() => onQueuedDraftReturnToInput(item.id)}')
    expect(source).toContain("title={t('chat.composerQueueRemove')}")
    expect(source).not.toContain('composerQueueRunNow')
    expect(source).not.toContain('queueTextActionButton')
    expect(source).not.toContain('queueEditInput')
  })
})
