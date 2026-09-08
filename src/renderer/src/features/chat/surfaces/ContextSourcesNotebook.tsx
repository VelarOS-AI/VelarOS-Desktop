import { type ReactElement, useEffect, useRef, useState } from 'react'
import { PulseIcon } from '@phosphor-icons/react'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  useChatTurnContext,
  cacheTurnContextSnapshot,
} from '@hooks/chat/turncontext/useChatTurnContext'
import { type MessageKey, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/WorkspaceDirectiveNotebook.module.css'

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
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <button type="button" role="menuitem" onClick={() => setOpen(!open)}>
          <PulseIcon size={17} />
          <span>{t('chat.contextSources')}</span>
        </button>
      </PopoverAnchor>
      <PopoverContent side="left" align="start" className={styles.popover}>
        <section className={styles.panel}>
          <h2 className={styles.title}>{t('chat.contextSourcesUsed')}</h2>
          {snapshot?.usedSources?.length ? (
            <ul>
              {snapshot.usedSources.map((item) => (
                <li key={`${item.sourceId}:${item.label}`}>
                  {item.label === item.sourceId && sourceNames[item.sourceId]
                    ? t(sourceNames[item.sourceId]!)
                    : item.label}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('chat.contextSourcesEmpty')}</p>
          )}
          <h3>{t('chat.contextSourcesAutomatic')}</h3>
          <p>{t('chat.contextSourcesDescription')}</p>
          {(snapshot?.sources ?? []).map((source) => (
            <div key={source.sourceId}>
              <span>
                {sourceNames[source.sourceId]
                  ? t(sourceNames[source.sourceId]!)
                  : t('chat.contextSourceOther')}
              </span>{' '}
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => void update(source.sourceId, !source.paused)}
              >
                {source.paused ? t('chat.contextSourcesResume') : t('chat.contextSourcesPause')}
              </button>
            </div>
          ))}
          {error && <p role="alert">{error}</p>}
        </section>
      </PopoverContent>
    </Popover>
  )
}
