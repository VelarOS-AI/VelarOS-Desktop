import { type KeyboardEvent, type ReactElement,useEffect, useRef, useState } from 'react'
import { SpinnerGapIcon } from '@phosphor-icons/react'

import { Button, Inline, Text, Textarea } from '@velaros/ui-foundation'

import { useLatest } from '@hooks/generic'
import { useAutoFocus } from '@hooks/ui/useAutoFocus'
import { useAutoResize } from '@hooks/ui/useAutoResize'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/chat/conversation/cards/ChatAwaitingInputCard.module.css'

interface ChatAwaitingInputCardProps {
  question: string | null
  onSubmit: (answer: string) => void | Promise<void>
}

const AWAITING_INPUT_MAX_HEIGHT = 112

export function ChatAwaitingInputCard({
  question,
  onSubmit,
}: ChatAwaitingInputCardProps): ReactElement {
  const { t } = useI18n()
  const onSubmitLatest = useLatest(onSubmit)
  const [answer, setAnswer] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const isComposingRef = useRef(false)
  const textareaRef = useAutoResize(answer, { maxHeight: AWAITING_INPUT_MAX_HEIGHT })
  const detail = question?.trim() || t('status.awaitingInputDescription')
  const hasAnswer = !answer.trim().isBlank
  const canSubmit = !submitting && hasAnswer
  const canContinue = !submitting && !hasAnswer

  useAutoFocus(textareaRef)

  useEffect(() => {
    setAnswer('')
  }, [question])

  async function submitAnswer(): Promise<void> {
    if (!canSubmit) {
      return
    }

    setSubmitting(true)
    try {
      await onSubmitLatest.current(answer)
    } finally {
      setSubmitting(false)
    }
  }

  async function continueExecution(): Promise<void> {
    if (!canContinue) {
      return
    }

    setSubmitting(true)
    try {
      await onSubmitLatest.current(t('status.awaitingInputContinueAnswer'))
    } finally {
      setSubmitting(false)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (isComposingRef.current) {
      return
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void submitAnswer()
    }
  }

  return (
    <div className={styles.root} role="group" aria-label={t('status.awaitingInput')}>
      <div className={styles.column}>
        <div className={styles.topRow}>
          <div className={styles.body}>
            <div className={styles.title}>{t('status.awaitingInputTitle')}</div>
            <div className={styles.description} title={detail}>
              {detail}
            </div>
          </div>
          <Inline className={styles.actions} gap="xs" justify="end" wrap="wrap">
            <Button
              size="sm"
              variant="ghost"
              className={styles.continueText}
              disabled={!canContinue}
              onClick={() => {
                void continueExecution()
              }}
            >
              {submitting && !hasAnswer ? (
                <SpinnerGapIcon size={15} className={styles.spinIcon} />
              ) : null}
              <Text>{t('status.awaitingInputContinue')}</Text>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className={styles.sendText}
              disabled={!canSubmit}
              onClick={() => {
                void submitAnswer()
              }}
            >
              {submitting && hasAnswer ? (
                <SpinnerGapIcon size={15} className={styles.spinIcon} />
              ) : null}
              <Text>
                {submitting ? t('status.awaitingInputSubmitting') : t('status.awaitingInputSubmit')}
              </Text>
            </Button>
          </Inline>
        </div>
        <Textarea
          ref={textareaRef}
          value={answer}
          rows={1}
          size="sm"
          variant="bare"
          className={styles.textarea}
          placeholder={t('status.awaitingInputPlaceholder')}
          disabled={submitting}
          onChange={(event) => setAnswer(event.currentTarget.value)}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => {
            isComposingRef.current = true
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false
          }}
        />
      </div>
    </div>
  )
}
