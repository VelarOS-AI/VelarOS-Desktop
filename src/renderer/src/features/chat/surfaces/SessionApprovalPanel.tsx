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

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <button type="button" role="menuitem" onClick={() => setOpen(!open)}>
          <ShieldCheckIcon size={17} />
          <span>{t('taskApproval.title')}</span>
        </button>
      </PopoverAnchor>
      <PopoverContent align="end" className={styles.panel}>
        <h3>{t('taskApproval.title')}</h3>
        <p>{t('taskApproval.description')}</p>
        {visibleError && <p role="alert">{visibleError}</p>}
        {loading && <p role="status">{t('taskApproval.loading')}</p>}
        {!loading && visibleRecords.length === 0 && <p>{t('taskApproval.empty')}</p>}
        <ul className={styles.list}>
          {visibleRecords.map((record) => (
            <li key={record.id} className={styles.record}>
              <strong>{record.label}</strong>
              {record.target && <pre>{record.target}</pre>}
              <span>{t(`taskApproval.${record.status}`)}</span>
              <span>
                {record.requester?.label ??
                  record.requester?.agentId ??
                  t('taskApproval.mainAgent')}
              </span>
              {record.reason && <p>{record.reason}</p>}
              {record.status !== 'revoked' && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending !== null}
                  onClick={() => void revoke(record.id)}
                >
                  {t(
                    record.status === 'denied' ? 'taskApproval.clearDenial' : 'taskApproval.revoke'
                  )}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
