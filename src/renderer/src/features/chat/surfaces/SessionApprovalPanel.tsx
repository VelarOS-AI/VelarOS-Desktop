import { type ReactElement, useEffect, useRef, useState } from 'react'
import { ShieldCheckIcon } from '@phosphor-icons/react'
import type { TaskApprovalRecord } from '@velaros-ai/agent/protocol'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/SessionApprovalPanel.module.css'

export function SessionApprovalPanel({ sessionId }: { sessionId: string }): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [owner, setOwner] = useState(sessionId)
  const [loading, setLoading] = useState(true)
  const [records, setRecords] = useState<TaskApprovalRecord[]>([])
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const revision = useRef(0)
  const mutating = useRef(false)

  useEffect(() => {
    if (!open) return
    let disposed = false
    setOwner(sessionId)
    setRecords([])
    setError(null)
    setPending(null)
    setLoading(true)
    mutating.current = false
    const load = async (): Promise<void> => {
      if (mutating.current) return
      const version = ++revision.current
      try {
        const result = await rendererIpc.chat.getTaskApprovals(sessionId)
        if (disposed || version !== revision.current) return
        setLoading(false)
        if (result.ok) {
          setRecords(result.data)
          setError(null)
        } else setError(result.error.message)
      } catch {
        if (!disposed && version === revision.current) {
          setLoading(false)
          setError(t('taskApproval.loadError'))
        }
      }
    }
    void load()
    const unsubscribe = rendererIpc.chat.onTaskApprovalsChanged((event) => {
      if (event.sessionId === sessionId) void load()
    })
    return () => {
      disposed = true
      revision.current++
      unsubscribe()
    }
  }, [open, sessionId, t])

  const revoke = async (id: string): Promise<void> => {
    const version = ++revision.current
    mutating.current = true
    setPending(id)
    try {
      const result = await rendererIpc.chat.revokeTaskApproval(sessionId, id)
      if (version !== revision.current) return
      if (result.ok) {
        setRecords(result.data)
        setError(null)
      } else setError(result.error.message)
    } catch {
      if (version === revision.current) setError(t('taskApproval.loadError'))
    } finally {
      if (version === revision.current) {
        mutating.current = false
        setPending(null)
      }
    }
  }

  const visibleRecords = owner === sessionId ? records : []
  const visibleError = owner === sessionId ? error : null
  const title = t('taskApproval.title')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/*
        触发器是溢出菜单里的一行；面板往左弹（side="left"），否则会盖住把它叫出来的那张菜单。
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
          <ShieldCheckIcon size={17} />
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
        <section className={styles.panel} aria-busy={loading}>
          <header className={styles.header}>
            <h2 className={styles.title}>{title}</h2>
          </header>

          <div className={styles.body}>
            <p className={styles.description}>{t('taskApproval.description')}</p>
            {loading && (
              <p className={styles.state} role="status">
                {t('taskApproval.loading')}
              </p>
            )}
            {!loading && visibleRecords.length === 0 && (
              <p className={styles.state}>{t('taskApproval.empty')}</p>
            )}
            {visibleRecords.length > 0 && (
              <ul className={styles.list}>
                {visibleRecords.map((record) => (
                  <li key={record.id} className={styles.record}>
                    <div className={styles.recordHeader}>
                      <strong className={styles.recordLabel}>{record.label}</strong>
                      <span className={styles.status} data-status={record.status}>
                        {t(`taskApproval.${record.status}`)}
                      </span>
                    </div>
                    {record.target && <pre className={styles.target}>{record.target}</pre>}
                    <p className={styles.meta}>
                      {record.requester?.label ??
                        record.requester?.agentId ??
                        t('taskApproval.mainAgent')}
                    </p>
                    {record.reason && <p className={styles.meta}>{record.reason}</p>}
                    {record.status !== 'revoked' && (
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending !== null}
                          onClick={() => void revoke(record.id)}
                        >
                          {t(
                            record.status === 'denied'
                              ? 'taskApproval.clearDenial'
                              : 'taskApproval.revoke'
                          )}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {visibleError && (
            <p className={styles.error} role="alert">
              {visibleError}
            </p>
          )}
        </section>
      </PopoverContent>
    </Popover>
  )
}
