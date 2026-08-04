import { type KeyboardEvent, type ReactElement, useEffect, useRef, useState } from 'react'
import { ArrowUpIcon, RobotIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import type { UserActionCard as UserActionCardType, UserActionFormValue } from '@velaros-ai/agent/protocol'
import { isArray, isBoolean, isEmpty, isString, Log } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import type { CloudSupportChatResponse } from '@velaros/ipc'

import { AskUserCarousel } from '@components/chat/conversation/tools/AskUserCarousel'
import {
  UserActionCard,
  type UserActionResolution,
} from '@components/chat/conversation/tools/UserActionCard'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import { projectUserActionCardForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import styles from '@/styles/components/account/SupportDialog.module.css'

interface SupportMessage {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly response?: CloudSupportChatResponse
}

function hasInteractionValue(value: LooseOptional<UserActionFormValue>): boolean {
  if (isArray(value)) return value.length > 0
  if (isString(value)) return !!value.trim()
  return value !== undefined
}

function formatInteractionValue(value: UserActionFormValue): string {
  if (isArray(value)) return value.join('、')
  if (isBoolean(value)) return value ? '是' : '否'
  return String(value)
}

function summarizeInteractionResolution(
  card: UserActionCardType,
  resolution: UserActionResolution,
  english: boolean
): string {
  if (!resolution.approved || resolution.actionKind === 'reject')
    return english
      ? `I cancelled the requested information for “${card.title}”.`
      : `我取消了「${card.title}」的信息补充。`

  const lines = (card.form?.fields ?? []).flatMap((field) => {
    const value = resolution.values?.[field.id]
    return hasInteractionValue(value) && value !== undefined
      ? [`${field.label}：${formatInteractionValue(value)}`]
      : []
  })
  if (resolution.message?.trim()) lines.push(resolution.message.trim())
  if (isEmpty(lines))
    return english ? `I confirmed “${card.title}”.` : `我已确认「${card.title}」。`
  return english
    ? `Here is the requested information for “${card.title}”:\n${lines.join('\n')}`
    : `我已补充「${card.title}」：\n${lines.join('\n')}`
}

export function SupportDialog({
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

  const resolveInteraction = (card: UserActionCardType, resolution: UserActionResolution): void => {
    const content = summarizeInteractionResolution(
      card,
      resolution,
      navigator.language.toLowerCase().startsWith('en')
    )
    void send(content)
  }

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('account.supportTitle')}
      size="lg"
      chroming="soft"
      bodyClassName={styles.body}
    >
      <div className={styles.supportShell}>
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
                {message.response?.interaction?.cards.map((card) => {
                  const block = {
                    type: 'user-action-card' as const,
                    card: projectUserActionCardForConversationUi(card),
                  }
                  return (
                    <div key={card.id} className={styles.interactionCard}>
                      {card.form?.presentation === 'wizard' ? (
                        <AskUserCarousel
                          block={block}
                          sessionId={`ai-support:${message.id}`}
                          disabled={sending}
                          onActionComplete={(resolution) => resolveInteraction(card, resolution)}
                        />
                      ) : (
                        <UserActionCard
                          block={block}
                          sessionId={`ai-support:${message.id}`}
                          disabled={sending}
                          onActionComplete={(resolution) => resolveInteraction(card, resolution)}
                        />
                      )}
                    </div>
                  )
                })}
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
          <IconButton
            shape="round"
            label={t('account.supportSend')}
            className={styles.sendButton}
            disabled={sending || !draft.trim()}
            onClick={() => void send()}
          >
            {sending ? (
              <SpinnerGapIcon size={16} className={styles.sendSpin} />
            ) : (
              <ArrowUpIcon size={16} weight="bold" />
            )}
          </IconButton>
        </div>
        {!!error && <p className={styles.error}>{error}</p>}
      </div>
    </SettingsPanelDialog>
  )
}
