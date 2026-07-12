import { type KeyboardEvent, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { PaperPlaneRightIcon, RobotIcon, ShieldCheckIcon, TicketIcon } from '@phosphor-icons/react'

import type { CloudSupportChatResponse } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import styles from '@/styles/components/shell/FeedbackDialog.module.css'

interface SupportMessage {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly response?: CloudSupportChatResponse
}

export function FeedbackDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const { askSupport } = useCloudAccount()
  const transcriptRef = useRef<HTMLDivElement>(null)
  const [messages, setMessages] = useState<SupportMessage[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const remaining = useMemo(
    () => messages.findLast((message) => message.response)?.response?.quota.remaining,
    [messages]
  )

  useEffect(() => {
    const transcript = transcriptRef.current
    if (transcript) transcript.scrollTop = transcript.scrollHeight
  }, [messages, sending])

  const reset = (): void => {
    setMessages([])
    setDraft('')
    setSending(false)
    setError(null)
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    if (sending) return
    onOpenChange(nextOpen)
    if (!nextOpen) reset()
  }

  const send = async (preset?: string): Promise<void> => {
    const content = (preset ?? draft).trim()
    if (!content || sending) return
    const history = messages.slice(-12).map(({ role, content: historyContent }) => ({
      role,
      content: historyContent,
    }))
    const userMessage: SupportMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content,
    }
    setMessages((current) => [...current, userMessage])
    setDraft('')
    setSending(true)
    setError(null)
    try {
      const response = await askSupport({
        message: content,
        history,
        locale: navigator.language,
        platform: navigator.platform || navigator.userAgent,
      })
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: response.answer,
          response,
        },
      ])
    } catch (reason) {
      Log.tag('ai-support').warn('AI support request failed', reason)
      setMessages((current) => current.filter((message) => message.id !== userMessage.id))
      setDraft(content)
      setError(reason instanceof Error ? reason.message : t('account.supportFailed'))
    } finally {
      setSending(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void send()
  }

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('account.supportTitle')}
      description={t('account.supportDescription')}
      size="lg"
      chroming="soft"
      bodyClassName={styles.body}
      footer={
        <div className={styles.footer}>
          <span>
            {remaining === undefined
              ? t('account.supportQuotaHint')
              : t('account.supportQuotaRemaining', { count: remaining })}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={sending}
            onClick={() => handleOpenChange(false)}
          >
            {t('common.close')}
          </Button>
        </div>
      }
    >
      <div className={styles.supportShell}>
        <div className={styles.securityNote}>
          <ShieldCheckIcon size={17} weight="duotone" />
          <span>{t('account.supportSecurityNote')}</span>
        </div>

        <div ref={transcriptRef} className={styles.transcript} aria-live="polite">
          <div className={styles.message} data-role="assistant">
            <span className={styles.botAvatar}>
              <RobotIcon size={18} weight="duotone" />
            </span>
            <div className={styles.bubble}>{t('account.supportWelcome')}</div>
          </div>
          {messages.map((message) => (
            <div key={message.id} className={styles.message} data-role={message.role}>
              {message.role === 'assistant' && (
                <span className={styles.botAvatar}>
                  <RobotIcon size={18} weight="duotone" />
                </span>
              )}
              <div className={styles.messageContent}>
                <div className={styles.bubble}>{message.content}</div>
                {!!message.response?.sources.length && (
                  <span className={styles.sources}>
                    {t('account.supportSources', {
                      sources: message.response.sources.map((source) => source.title).join('、'),
                    })}
                  </span>
                )}
                {message.response?.outcome === 'feedback_submitted' && (
                  <span className={styles.ticket}>
                    <TicketIcon size={14} />
                    {t('account.supportTicketCreated')}
                  </span>
                )}
              </div>
            </div>
          ))}
          {sending && (
            <div className={styles.message} data-role="assistant">
              <span className={styles.botAvatar}>
                <RobotIcon size={18} weight="duotone" />
              </span>
              <div className={styles.thinking}>
                <i />
                <i />
                <i />
              </div>
            </div>
          )}
        </div>

        {messages.length === 0 && (
          <div className={styles.suggestions}>
            {[
              t('account.supportSuggestionLogin'),
              t('account.supportSuggestionModel'),
              t('account.supportSuggestionFeedback'),
            ].map((suggestion) => (
              <button key={suggestion} type="button" onClick={() => void send(suggestion)}>
                {suggestion}
              </button>
            ))}
          </div>
        )}

        <div className={styles.composer}>
          <Textarea
            rows={3}
            maxLength={2_000}
            value={draft}
            placeholder={t('account.supportPlaceholder')}
            aria-label={t('account.supportTitle')}
            disabled={sending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <Button
            size="sm"
            className={styles.sendButton}
            disabled={sending || !draft.trim()}
            onClick={() => void send()}
          >
            <PaperPlaneRightIcon size={16} weight="fill" />
            {t('account.supportSend')}
          </Button>
        </div>
        {!!error && <p className={styles.error}>{error}</p>}
      </div>
    </SettingsPanelDialog>
  )
}
