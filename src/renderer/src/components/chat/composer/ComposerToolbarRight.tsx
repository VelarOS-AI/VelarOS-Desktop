import React, { memo } from 'react'
import {
  ArrowUpIcon,
  MicrophoneIcon,
  MicrophoneSlashIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Inline } from '@velaros/ui/primitives/layout/Inline'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerToolbarRightChromeProps {
  rightActions?: ReactNode
}

export interface ComposerToolbarRightVoiceProps {
  showVoiceInput: boolean
  voiceInputLabel: string
  voiceInputTitle: string
  voiceInputDisabled: boolean
  isVoiceListening: boolean
  voiceInputSupported: boolean
  voiceButtonClassName: string
  onToggleVoiceInput: () => void
}

export interface ComposerToolbarRightSendProps {
  showSendButton: boolean
  sendButtonTitle: string
  canSend: boolean
  isSubmitting: boolean
  sendButtonClassName: string
  onSendClick: () => void
}

export interface ComposerToolbarRightStopProps {
  showStopButton: boolean
  stopButtonLabel: string
  stopButtonDisabled?: boolean
  stopButtonPending?: boolean
  onStop?: () => void | Promise<void>
}

export interface ComposerToolbarRightProps {
  chrome: ComposerToolbarRightChromeProps
  submitSlot?: ReactNode
  voice: ComposerToolbarRightVoiceProps
  send: ComposerToolbarRightSendProps
  stop: ComposerToolbarRightStopProps
}

function ComposerToolbarRightInner({
  chrome: { rightActions },
  submitSlot,
  voice: {
    showVoiceInput,
    voiceInputLabel,
    voiceInputTitle,
    voiceInputDisabled,
    isVoiceListening,
    voiceInputSupported,
    voiceButtonClassName,
    onToggleVoiceInput,
  },
  send: {
    showSendButton,
    sendButtonTitle,
    canSend,
    isSubmitting,
    sendButtonClassName,
    onSendClick,
  },
  stop: {
    showStopButton,
    stopButtonLabel,
    stopButtonDisabled = false,
    stopButtonPending = false,
    onStop,
  },
}: ComposerToolbarRightProps): ReactElement {
  return (
    <Inline className={styles.toolbarRight} gap="sm">
      {rightActions}
      {showVoiceInput && (
        <IconButton
          label={voiceInputLabel}
          title={voiceInputTitle}
          size="icon-sm"
          onClick={onToggleVoiceInput}
          disabled={voiceInputDisabled}
          aria-pressed={isVoiceListening}
          className={voiceButtonClassName}
        >
          {voiceInputSupported ? (
            <MicrophoneIcon size={14} weight={isVoiceListening ? 'fill' : 'regular'} />
          ) : (
            <MicrophoneSlashIcon size={14} />
          )}
        </IconButton>
      )}
      {submitSlot}
      {!submitSlot && showSendButton && (
        <IconButton
          variant="ghost"
          label={sendButtonTitle}
          title={sendButtonTitle}
          size="icon"
          onClick={onSendClick}
          disabled={!canSend}
          className={sendButtonClassName}
        >
          {isSubmitting ? (
            <SpinnerGapIcon size={16} className={styles.spinIcon} />
          ) : (
            <ArrowUpIcon size={16} weight="bold" />
          )}
        </IconButton>
      )}
      {!submitSlot && showStopButton && onStop && (
        <IconButton
          variant="ghost"
          size="icon"
          label={stopButtonLabel}
          title={stopButtonLabel}
          onClick={onStop}
          disabled={stopButtonDisabled}
          className={styles.stopButton}
        >
          {stopButtonPending ? (
            <SpinnerGapIcon size={16} className={styles.spinIcon} />
          ) : (
            <span className={styles.stopButtonIcon} aria-hidden />
          )}
        </IconButton>
      )}
    </Inline>
  )
}

export const ComposerToolbarRight = memo(ComposerToolbarRightInner)
ComposerToolbarRight.displayName = 'ComposerToolbarRight'
