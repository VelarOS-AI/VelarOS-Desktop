import { type ReactElement, useEffect, useState } from 'react'
import {
  BookOpenTextIcon,
  QuestionIcon,
  SpinnerGapIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import type { ActiveContextArtifact, ActiveDirectiveType } from '@velaros-ai/agent/protocol'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import { BubbleTooltip } from '@velaros-ai/ui/primitives/overlays/Tooltip'

import { type MessageKey, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/WorkspaceDirectiveNotebook.module.css'

interface WorkspaceDirectiveNotebookProps {
  sessionId: string
}

const DirectiveTypeKeys: Record<ActiveDirectiveType, MessageKey> = {
  prohibition: 'chat.workspaceDirectiveNotebookTypeProhibition',
  preference: 'chat.workspaceDirectiveNotebookTypePreference',
  process: 'chat.workspaceDirectiveNotebookTypeProcess',
  requirement: 'chat.workspaceDirectiveNotebookTypeRequirement',
  other: 'chat.workspaceDirectiveNotebookTypeOther',
}

function readDirectiveType(artifact: ActiveContextArtifact): ActiveDirectiveType {
  const value = artifact.metadata?.directiveType
  return typeof value === 'string' && value in DirectiveTypeKeys
    ? (value as ActiveDirectiveType)
    : 'other'
}

export function WorkspaceDirectiveNotebook({
  sessionId,
}: WorkspaceDirectiveNotebookProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [directives, setDirectives] = useState<ActiveContextArtifact[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Nullable<string>>(null)
  const [confirmingId, setConfirmingId] = useState<Nullable<string>>(null)
  const [removingId, setRemovingId] = useState<Nullable<string>>(null)

  useEffect(() => {
    let disposed = false

    const load = async (): Promise<void> => {
      setLoading(true)
      const result = await rendererIpc.chat.listActiveDirectives(sessionId)
      if (disposed) return

      if (result.ok) {
        setDirectives(result.data)
        setError(null)
      } else {
        setDirectives([])
        setError(result.error.message || t('chat.workspaceDirectiveNotebookLoadError'))
      }
      setLoading(false)
    }

    setDirectives([])
    setError(null)
    setConfirmingId(null)
    setRemovingId(null)
    void load()

    const unsubscribe = rendererIpc.chat.onActiveDirectivesChanged((event) => {
      if (event.sessionId === sessionId) void load()
    })

    return () => {
      disposed = true
      unsubscribe()
    }
  }, [sessionId, t])

  const removeDirective = async (id: string): Promise<void> => {
    setRemovingId(id)
    setError(null)
    const result = await rendererIpc.chat.archiveActiveDirective({ sessionId, ids: [id] })

    if (result.ok) {
      setDirectives((current) => current.filter((directive) => directive.id !== id))
      setConfirmingId(null)
    } else {
      setError(result.error.message || t('chat.workspaceDirectiveNotebookRemoveError'))
    }
    setRemovingId(null)
  }

  const count = directives.length
  const buttonTitle = t('chat.workspaceDirectiveNotebookButton', { count })

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) setConfirmingId(null)
      }}
    >
      {/*
        触发器是**溢出菜单里的一行**，不是顶栏上的独立图标：记账本属于低频入口，
        它与调试面板、会话记忆撤出一起收在「⋯」里（见 ChatTopBarOverflowMenu）。
        面板往左弹（side="left"），否则会盖住把它叫出来的那张菜单。
      */}
      <PopoverAnchor asChild>
        <button
          type="button"
          role="menuitem"
          className={styles.trigger}
          title={buttonTitle}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-active={open}
          onClick={() => setOpen((current) => !current)}
        >
          <BookOpenTextIcon size={17} weight={count > 0 ? 'fill' : 'regular'} />
          <span>{t('chat.workspaceDirectiveNotebookTitle')}</span>
          {count > 0 && <span className={styles.count}>{count}</span>}
        </button>
      </PopoverAnchor>

      <PopoverContent
        align="start"
        side="left"
        sideOffset={8}
        widthStrategy="content"
        className={styles.popover}
      >
        <section className={styles.panel} aria-busy={loading}>
          <header className={styles.header}>
            <div className={styles.heading}>
              <h2 className={styles.title}>{t('chat.workspaceDirectiveNotebookTitle')}</h2>
              <BubbleTooltip
                side="bottom"
                content={t('chat.workspaceDirectiveNotebookDescription')}
                ariaLabel={t('chat.workspaceDirectiveNotebookDescription')}
              >
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  className={styles.help}
                  label={t('chat.workspaceDirectiveNotebookDescription')}
                >
                  <QuestionIcon size={14} />
                </IconButton>
              </BubbleTooltip>
            </div>
            <span className={styles.total}>{count}</span>
          </header>

          {loading && count === 0 ? (
            <div className={styles.state}>
              <SpinnerGapIcon className={styles.spinner} size={16} />
              {t('chat.workspaceDirectiveNotebookLoading')}
            </div>
          ) : count === 0 ? (
            <div className={styles.state}>{t('chat.workspaceDirectiveNotebookEmpty')}</div>
          ) : (
            <div className={styles.list}>
              {directives.map((directive) => {
                const confirming = confirmingId === directive.id
                const removing = removingId === directive.id
                return (
                  <article key={directive.id} className={styles.item}>
                    <div className={styles.itemHeader}>
                      <div className={styles.itemTitleRow}>
                        <span className={styles.type}>
                          {t(DirectiveTypeKeys[readDirectiveType(directive)])}
                        </span>
                        <strong className={styles.itemTitle}>{directive.title}</strong>
                      </div>
                      {!confirming && (
                        <IconButton
                          variant="ghost"
                          size="icon-sm"
                          className={styles.removeIcon}
                          label={t('chat.workspaceDirectiveNotebookRemove')}
                          title={t('chat.workspaceDirectiveNotebookRemove')}
                          disabled={removingId !== null}
                          onClick={() => setConfirmingId(directive.id)}
                        >
                          <TrashIcon size={15} />
                        </IconButton>
                      )}
                    </div>
                    <p className={styles.content}>{directive.content}</p>
                    {confirming && (
                      <div className={styles.confirmation}>
                        <span>{t('chat.workspaceDirectiveNotebookConfirm')}</span>
                        <div className={styles.confirmationActions}>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={removing}
                            onClick={() => setConfirmingId(null)}
                          >
                            {t('chat.workspaceDirectiveNotebookCancel')}
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={removing}
                            onClick={() => void removeDirective(directive.id)}
                          >
                            {removing
                              ? t('chat.workspaceDirectiveNotebookRemoving')
                              : t('chat.workspaceDirectiveNotebookRemove')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          {error && <p className={styles.error}>{error}</p>}
        </section>
      </PopoverContent>
    </Popover>
  )
}
