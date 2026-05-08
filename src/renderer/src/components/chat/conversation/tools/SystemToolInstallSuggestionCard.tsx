import { useState, type ReactElement } from 'react'
import {
  CaretRightIcon,
  CheckCircleIcon,
  SpinnerGapIcon,
  WrenchIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import type { ContentBlock } from '@shared/types'
import { Button, Textarea } from '@/components/ui'
import { useSystemToolInstallSuggestionViewModel } from '@/hooks/chat/messages/useSystemToolInstallSuggestionViewModel'
import { useI18n } from '@/i18n'
import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const InsertDraftEventName = 'velaros:insert-chat-draft'

export function SystemToolInstallSuggestionCard({
  block,
}: {
  block: Extract<ContentBlock, { type: 'system-tool-install-suggestion' }>
}): ReactElement {
  const { locale, t } = useI18n()
  const [isRejecting, setIsRejecting] = useState(false)
  const [rejectionText, setRejectionText] = useState('')
  const suggestion = block.suggestion
  const installAction = useSystemToolInstallSuggestionViewModel({ suggestion })
  const onlineAlternative = suggestion.alternatives?.find(
    (alternative) => alternative.id === 'browser-online'
  )
  const getLocalizedText = (text: { 'zh-CN': string; 'en-US': string }): string =>
    text[locale] ?? text['zh-CN'] ?? text['en-US']

  const buttonLabel =
    installAction.status === 'installing'
      ? t('systemToolInstall.installing')
      : installAction.status === 'installed'
        ? t('systemToolInstall.installed')
        : t('systemToolInstall.install')
  const title = t('systemToolInstall.suggestionTitle', { label: suggestion.label })
  const description = t('systemToolInstall.suggestionDescription', { command: suggestion.command })
  const buildRejectDraft = (): string => {
    const trimmed = rejectionText.trim()
    if (trimmed) {
      return t('systemToolInstall.rejectDraftWithReason', {
        label: suggestion.label,
        reason: trimmed,
      })
    }

    return t('systemToolInstall.rejectDraftFallback', { label: suggestion.label })
  }
  const handleTellModel = (): void => {
    window.dispatchEvent(
      new CustomEvent(InsertDraftEventName, {
        detail: {
          text: buildRejectDraft(),
        },
      })
    )
  }
  const handleUseAlternative = (): void => {
    if (!onlineAlternative) {
      return
    }

    window.dispatchEvent(
      new CustomEvent(InsertDraftEventName, {
        detail: {
          text: getLocalizedText(onlineAlternative.draft),
        },
      })
    )
  }

  return (
    <div className={styles.systemToolSuggestionCard}>
      <div className={styles.systemToolSuggestionIcon} aria-hidden="true">
        {installAction.status === 'installed' ? (
          <CheckCircleIcon size={17} weight="fill" />
        ) : installAction.status === 'failed' ? (
          <XCircleIcon size={17} weight="fill" />
        ) : (
          <WrenchIcon size={17} weight="duotone" />
        )}
      </div>
      <div className={styles.systemToolSuggestionBody}>
        <div className={styles.systemToolSuggestionTitle}>{title}</div>
        <div className={styles.systemToolSuggestionDescription}>{description}</div>
        {suggestion.installCommand ? (
          <code className={styles.systemToolSuggestionCommand}>{suggestion.installCommand}</code>
        ) : null}
        {onlineAlternative ? (
          <div className={styles.systemToolSuggestionAlternativeDescription}>
            {getLocalizedText(onlineAlternative.description)}
          </div>
        ) : null}
        {isRejecting ? (
          <div className={styles.systemToolSuggestionRejectPanel}>
            <label className={styles.systemToolSuggestionRejectLabel}>
              {t('confirmation.optionalNote')}
            </label>
            <Textarea
              size="sm"
              className={styles.systemToolSuggestionRejectTextarea}
              value={rejectionText}
              placeholder={t('systemToolInstall.suggestionRejectionPlaceholder')}
              onChange={(event) => setRejectionText(event.currentTarget.value)}
              autoFocus
            />
            <div className={styles.systemToolSuggestionRejectActions}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setIsRejecting(false)
                  setRejectionText('')
                }}
              >
                {t('confirmation.back')}
              </Button>
              <Button size="sm" variant="outline" onClick={handleTellModel}>
                {t('systemToolInstall.tellModel')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      <Button
        size="sm"
        variant={installAction.status === 'installed' ? 'secondary' : 'default'}
        disabled={
          !installAction.canInstall ||
          installAction.status === 'installing' ||
          installAction.status === 'installed'
        }
        onClick={installAction.install}
        className={styles.systemToolSuggestionButton}
      >
        {installAction.status === 'installing' ? (
          <SpinnerGapIcon size={14} />
        ) : (
          <WrenchIcon size={14} />
        )}
        {buttonLabel}
      </Button>
      {onlineAlternative ? (
        <Button
          size="sm"
          variant="outline"
          onClick={handleUseAlternative}
          className={styles.systemToolSuggestionButton}
        >
          <CaretRightIcon size={14} />
          {getLocalizedText(onlineAlternative.label)}
        </Button>
      ) : null}
      {!isRejecting ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setIsRejecting(true)}
          className={styles.systemToolSuggestionButton}
        >
          {t('systemToolInstall.doNotInstall')}
        </Button>
      ) : null}
    </div>
  )
}
