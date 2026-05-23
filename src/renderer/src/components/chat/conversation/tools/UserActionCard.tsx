import {
  ArrowSquareOutIcon,
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  InfoIcon,
  PlusIcon,
  PuzzlePieceIcon,
  WarningCircleIcon,
  WrenchIcon,
  XIcon,
} from '@phosphor-icons/react'
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'

import { ActionCard, ActionCardIconButton } from '@velaros/ui-velar'

import type {
  ChatPromptFeatureId,
  ContentBlock,
  UserActionCardActionIcon,
  UserActionCardIcon,
  UserActionCardPrimaryAction,
  UserActionCardTone,
} from '@shared/types'
import { useI18n } from '@/i18n'

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
const CompletedActionStoragePrefix = 'velaros:user-action-card-completed:'
const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>([
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'browser',
  'widget',
])

type ActionCardTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'

const completedActionKeys = new Set<string>()

function normalizePromptFeatures(features: readonly string[]): ChatPromptFeatureId[] {
  return features.filter((feature): feature is ChatPromptFeatureId =>
    PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
  )
}

function renderCardIcon(icon: UserActionCardIcon): ReactElement {
  switch (icon) {
    case 'warning':
      return <WarningCircleIcon size={17} weight="bold" />
    case 'plugin':
      return (
        <span style={{ color: 'var(--status-amber)' }}>
          <PuzzlePieceIcon size={17} weight="bold" />
        </span>
      )
    case 'tool':
      return <WrenchIcon size={17} weight="duotone" />
    case 'workspace':
      return <FolderOpenIcon size={17} weight="duotone" />
    case 'memory':
      return <DatabaseIcon size={17} weight="duotone" />
    case 'info':
    default:
      return <InfoIcon size={17} weight="bold" />
  }
}

function renderActionIcon(icon: Nullable<UserActionCardActionIcon>): ReactElement {
  switch (icon) {
    case 'plus':
      return <PlusIcon size={15} weight="bold" />
    case 'open':
    case 'send':
      return <ArrowSquareOutIcon size={15} weight="bold" />
    case 'confirm':
    default:
      return <CheckIcon size={15} weight="bold" />
  }
}

function normalizeTone(tone: UserActionCardTone): ActionCardTone {
  return tone === 'danger' ? 'error' : tone
}

function selectCardTone(card: {
  icon: UserActionCardIcon
  tone: UserActionCardTone
}): ActionCardTone {
  return card.icon === 'plugin' ? 'warning' : normalizeTone(card.tone)
}

function shouldDisableAfterCompletion(
  card: Extract<ContentBlock, { type: 'user-action-card' }>['card'],
  action: UserActionCardPrimaryAction
): boolean {
  if (!card.blocking) {
    return false
  }

  return (
    action.disableAfterClick === true || (action.kind === 'enable_prompt_features' && card.blocking)
  )
}

function buildActionCompletionKey(
  sessionId: string,
  cardId: string,
  action: UserActionCardPrimaryAction
): string {
  return `${sessionId}:${cardId}:${action.kind}`
}

function isActionCompleted(key: string): boolean {
  if (completedActionKeys.has(key)) {
    return true
  }

  try {
    return window.localStorage.getItem(`${CompletedActionStoragePrefix}${key}`) === '1'
  } catch {
    return false
  }
}

function markActionCompleted(key: string): void {
  completedActionKeys.add(key)
  try {
    window.localStorage.setItem(`${CompletedActionStoragePrefix}${key}`, '1')
  } catch {
    // localStorage may be unavailable in restricted renderer contexts; the in-memory guard remains.
  }
}

export function UserActionCard({
  block,
  onActionComplete,
  onDismiss,
  primaryActionDisabled = false,
  sessionId,
}: {
  block: Extract<ContentBlock, { type: 'user-action-card' }>
  onActionComplete?: () => void | Promise<void>
  onDismiss?: () => void
  primaryActionDisabled?: boolean
  sessionId: string
}): ReactElement {
  const { t } = useI18n()
  const card = block.card
  const action = card.primaryAction
  const actionCompletionKey = action ? buildActionCompletionKey(sessionId, card.id, action) : null
  const disableAfterCompletion = action ? shouldDisableAfterCompletion(card, action) : false
  const [completed, setCompleted] = useState(() =>
    disableAfterCompletion && actionCompletionKey ? isActionCompleted(actionCompletionKey) : false
  )
  const [isActionPending, setIsActionPending] = useState(false)
  const completedRef = useRef(completed)
  const pendingRef = useRef(false)
  const promptFeatures = useMemo(
    () =>
      action?.kind === 'enable_prompt_features'
        ? normalizePromptFeatures(action.promptFeatures)
        : [],
    [action]
  )

  useEffect(() => {
    const nextCompleted =
      disableAfterCompletion && actionCompletionKey ? isActionCompleted(actionCompletionKey) : false
    completedRef.current = nextCompleted
    setCompleted(nextCompleted)
  }, [actionCompletionKey, disableAfterCompletion])

  useEffect(() => {
    completedRef.current = completed
  }, [completed])

  const handlePrimaryAction = (): void => {
    if (!action) {
      return
    }
    if (primaryActionDisabled) {
      return
    }

    if (action.kind === 'enable_prompt_features') {
      if (promptFeatures.isEmpty) {
        return
      }

      if (
        (disableAfterCompletion || onActionComplete) &&
        (completedRef.current || pendingRef.current)
      ) {
        return
      }

      if (disableAfterCompletion || onActionComplete) {
        pendingRef.current = true
        setIsActionPending(true)
      }

      window.dispatchEvent(
        new CustomEvent(PromptFeaturesEnabledEventName, {
          detail: {
            sessionId,
            promptFeatures,
            settle:
              disableAfterCompletion || onActionComplete
                ? ({ ok }: { ok: boolean }) => {
                    pendingRef.current = false
                    setIsActionPending(false)
                    if (ok) {
                      if (actionCompletionKey) {
                        markActionCompleted(actionCompletionKey)
                      }
                      completedRef.current = true
                      setCompleted(true)
                      void onActionComplete?.()
                    }
                  }
                : undefined,
          },
        })
      )
      if (!disableAfterCompletion && !onActionComplete) {
        setCompleted(true)
      }
      return
    }

    if (
      (disableAfterCompletion || onActionComplete) &&
      (completedRef.current || pendingRef.current)
    ) {
      return
    }

    if (onActionComplete) {
      pendingRef.current = true
      setIsActionPending(true)
    }
    if (disableAfterCompletion && actionCompletionKey) {
      markActionCompleted(actionCompletionKey)
    }
    completedRef.current = true
    setCompleted(true)
    void Promise.resolve(onActionComplete?.()).finally(() => {
      pendingRef.current = false
      setIsActionPending(false)
    })
  }

  const disabled =
    !action ||
    primaryActionDisabled ||
    (action.kind === 'enable_prompt_features' && promptFeatures.isEmpty) ||
    isActionPending ||
    (completed && disableAfterCompletion)

  return (
    <ActionCard
      className="velar-action-card-chromeless"
      tone={selectCardTone(card)}
      icon={renderCardIcon(card.icon)}
      title={card.title}
      description={
        completed && action?.completedDescription ? action.completedDescription : card.description
      }
      actions={
        action || onDismiss ? (
          <>
            {action ? (
              <ActionCardIconButton
                label={completed && action.completedLabel ? action.completedLabel : action.label}
                disabled={disabled}
                onClick={handlePrimaryAction}
              >
                {renderActionIcon(action.icon ?? null)}
              </ActionCardIconButton>
            ) : null}
            {onDismiss ? (
              <ActionCardIconButton
                label={t('sessionStickyDock.dismissAria')}
                title={t('sessionStickyDock.dismissAria')}
                onClick={onDismiss}
              >
                <XIcon size={15} weight="bold" />
              </ActionCardIconButton>
            ) : null}
          </>
        ) : null
      }
    />
  )
}
