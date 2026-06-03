import React from 'react'
import {
  ArrowUpIcon,
  MicrophoneIcon,
  MicrophoneSlashIcon,
  PaperPlaneRightIcon,
  SpinnerGapIcon,
  StopIcon,
} from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import { IconButton, Inline } from '@velaros/ui-foundation'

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
  sendShowsPaperPlaneIcon: boolean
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

export function ComposerToolbarRight({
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
    sendShowsPaperPlaneIcon,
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
          label={sendButtonTitle}
          title={sendButtonTitle}
          size="icon"
          onClick={onSendClick}
          disabled={!canSend}
          className={sendButtonClassName}
        >
          {isSubmitting ? (
            <SpinnerGapIcon size={16} className={styles.spinIcon} />
          ) : sendShowsPaperPlaneIcon ? (
            <PaperPlaneRightIcon size={16} weight="fill" />
          ) : (
            <ArrowUpIcon size={16} weight="bold" />
          )}
        </IconButton>
      )}
      {!submitSlot && showStopButton && onStop && (
        <IconButton
          variant="outline"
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
            <StopIcon size={16} weight="fill" />
          )}
        </IconButton>
      )}
    </Inline>
  )
}
