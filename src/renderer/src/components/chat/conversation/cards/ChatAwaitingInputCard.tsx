import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { ArrowRightIcon, ArrowUpIcon, QuestionIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { Button, Inline, Textarea } from '@/components/ui'
import { useAutoFocus } from '@/hooks/ui/useAutoFocus'
import { useAutoResize } from '@/hooks/ui/useAutoResize'
import { useI18n } from '@/i18n'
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
      await onSubmit(answer)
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
      await onSubmit(t('status.awaitingInputContinueAnswer'))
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
      <div className={styles.body}>
        <div className={styles.header}>
          <div className={styles.icon} aria-hidden="true">
            <QuestionIcon size={15} weight="fill" />
          </div>
          <div className={styles.title}>{t('status.awaitingInputTitle')}</div>
          <div className={styles.question} title={detail}>
            {detail}
          </div>
        </div>
        <div className={styles.controlRow}>
          <Textarea
            ref={textareaRef}
            value={answer}
            rows={1}
            size="sm"
            variant="ghost"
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
          <Inline className={styles.actions} gap="xs" justify="end" wrap="wrap">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={styles.continueButton}
              disabled={!canContinue}
              onClick={() => {
                void continueExecution()
              }}
            >
              {submitting && !hasAnswer ? (
                <SpinnerGapIcon size={15} className={styles.spinIcon} />
              ) : (
                <ArrowRightIcon size={15} weight="bold" />
              )}
              <span>{t('status.awaitingInputContinue')}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              className={styles.sendButton}
              disabled={!canSubmit}
              onClick={() => {
                void submitAnswer()
              }}
            >
              {submitting && hasAnswer ? (
                <SpinnerGapIcon size={15} className={styles.spinIcon} />
              ) : (
                <ArrowUpIcon size={15} weight="bold" />
              )}
              <span>
                {submitting ? t('status.awaitingInputSubmitting') : t('status.awaitingInputSubmit')}
              </span>
            </Button>
          </Inline>
        </div>
      </div>
    </div>
  )
}
