import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { ArrowRightIcon, ArrowUpIcon, QuestionIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { Button, Inline, Textarea } from '@/components/ui'
import { useAutoFocus } from '@/hooks/ui/useAutoFocus'
import { useAutoResize } from '@/hooks/ui/useAutoResize'
import { useI18n } from '@/i18n'
import styles from '@/styles/ChatAwaitingInputCard.module.css'

interface ChatAwaitingInputCardProps {
  question: string | null
  onSubmit: (answer: string) => void | Promise<void>
}

export function ChatAwaitingInputCard({
  question,
  onSubmit,
}: ChatAwaitingInputCardProps): ReactElement {
  const { t } = useI18n()
  const [answer, setAnswer] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const isComposingRef = useRef(false)
  const textareaRef = useAutoResize(answer)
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
      <div className={styles.icon}>
        <QuestionIcon size={18} weight="fill" />
      </div>
      <div className={styles.body}>
        <div className={styles.title}>{t('status.awaitingInputTitle')}</div>
        <div className={styles.question}>{detail}</div>
        <Textarea
          ref={textareaRef}
          value={answer}
          rows={2}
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
        <Inline className={styles.actions} gap="sm" justify="end">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className={styles.submit}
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
            className={styles.submit}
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
  )
}
