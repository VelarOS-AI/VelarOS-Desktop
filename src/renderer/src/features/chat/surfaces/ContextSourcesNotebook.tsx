import { type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { PulseIcon } from '@phosphor-icons/react'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  useChatTurnContext,
  cacheTurnContextSnapshot,
} from '@hooks/chat/turncontext/useChatTurnContext'
import { type MessageKey, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/ContextSourcesNotebook.module.css'

const sourceNames: Record<string, MessageKey> = {
  'workspace.filesystem-touches': 'chat.contextSourceFiles',
  'workspace.project-roots': 'chat.contextSourceProjects',
  'task.lifecycle': 'chat.contextSourceTasks',
  'memory.recall': 'chat.sessionMemoryRecall',
  'browser.manual-activity': 'chat.contextSourceBrowserActivity',
  'browser.current-page': 'chat.contextSourceBrowserPage',
}

export function ContextSourcesNotebook({
  sessionId,
  space,
}: {
  sessionId: string
  space: WorkspaceSpaceKind
}): ReactElement {
  return <ContextSourcesForSession key={sessionId} sessionId={sessionId} space={space} />
}

function ContextSourcesForSession({
  sessionId,
  space,
}: {
  sessionId: string
  space: WorkspaceSpaceKind
}): ReactElement {
  const { t } = useI18n()
  const snapshot = useChatTurnContext(sessionId, space)
  const rowIdPrefix = useId()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const update = async (sourceId: string, paused: boolean): Promise<void> => {
    setPending(sourceId)
    setError(null)
    try {
      const result = await rendererIpc.chat.setTurnContextSourcePaused({
        sessionId,
        space,
        sourceId,
        paused,
      })
      if (result.ok) cacheTurnContextSnapshot(result.data)
      else if (active.current) setError(result.error.message)
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : t('chat.contextSourcesUpdateFailed'))
    } finally {
      if (active.current) setPending(null)
    }
  }
  const usedSources = snapshot?.usedSources ?? []
  const sources = snapshot?.sources ?? []
  const title = t('chat.contextSources')
  const resolveSourceName = (sourceId: string): string =>
    sourceNames[sourceId] ? t(sourceNames[sourceId]!) : t('chat.contextSourceOther')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/*
        触发器是溢出菜单里的一行（行样式由 ChatTopBarControls 的 .overflowMenuList 统一给），
        面板往左弹，否则会盖住把它叫出来的那张菜单——与「长期指令」记账本同一套摆法。
      */}
      <PopoverAnchor asChild>
        <button
          type="button"
          role="menuitem"
          title={title}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-active={open}
          onClick={() => setOpen(!open)}
        >
          <PulseIcon size={17} />
          <span>{title}</span>
        </button>
      </PopoverAnchor>
      <PopoverContent
        side="left"
        align="start"
        sideOffset={8}
        widthStrategy="content"
        className={styles.popover}
      >
        <section className={styles.panel}>
          <header className={styles.header}>
            <h2 className={styles.title}>{title}</h2>
          </header>

          <div className={styles.body}>
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>{t('chat.contextSourcesUsed')}</h3>
              {usedSources.length > 0 ? (
                <ul className={styles.usedList}>
                  {usedSources.map((item) => (
                    <li key={`${item.sourceId}:${item.label}`} className={styles.usedItem}>
                      {item.label === item.sourceId && sourceNames[item.sourceId]
                        ? t(sourceNames[item.sourceId]!)
                        : item.label}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>{t('chat.contextSourcesEmpty')}</p>
              )}
            </section>

            {sources.length > 0 && (
              <section className={styles.section}>
                <h3 className={styles.sectionTitle}>{t('chat.contextSourcesAutomatic')}</h3>
                <ul className={styles.sourceList}>
                  {sources.map((source) => {
                    const labelId = `${rowIdPrefix}-${source.sourceId}`
                    return (
                      <li
                        key={source.sourceId}
                        className={styles.sourceRow}
                        data-paused={source.paused}
                      >
                        <span className={styles.sourceName} id={labelId}>
                          {resolveSourceName(source.sourceId)}
                        </span>
                        {/*
                          开关比「暂停 / 恢复」按钮更合适：这里是**持久的二元状态**，
                          按钮只写得出动作、写不出当前是开是关，读者得反推。
                          开 = 继续自动附加，关 = 本任务暂停；动作文案挪到 title 上当提示。
                        */}
                        <Switch
                          size="xs"
                          checked={!source.paused}
                          disabled={pending !== null}
                          aria-labelledby={labelId}
                          title={
                            source.paused
                              ? t('chat.contextSourcesResume')
                              : t('chat.contextSourcesPause')
                          }
                          onCheckedChange={(next) => void update(source.sourceId, !next)}
                        />
                      </li>
                    )
                  })}
                </ul>
                <p className={styles.hint}>{t('chat.contextSourcesDescription')}</p>
              </section>
            )}
          </div>

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </section>
      </PopoverContent>
    </Popover>
  )
}
