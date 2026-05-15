/** 全局轻量通知（Radix Toast）：单条 notice 队列式展示，失败不应阻塞业务流程。 */
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react'
import {
  CheckCircleIcon,
  InfoIcon,
  WarningCircleIcon,
  XCircleIcon,
  XIcon,
} from '@phosphor-icons/react'
import * as ToastPrimitive from '@radix-ui/react-toast'

import { Button, IconButton } from '@velaros/ui-foundation'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/ui/TransientPopup.module.css'

export type GlobalMessageTone = 'error' | 'warning' | 'success' | 'info'

export interface GlobalMessageOptions {
  title: string
  description?: string
  tone?: GlobalMessageTone
  duration?: number
  actionLabel?: string
  actionNode?: React.ReactNode
  showClose?: boolean
  onAction?: () => void
  onClose?: () => void
}

export interface GlobalMessageApi {
  open: (options: GlobalMessageOptions) => void
  success: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  info: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  warning: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  error: (options: Omit<GlobalMessageOptions, 'tone'>) => void
  clear: () => void
}

interface GlobalMessageState extends Required<Pick<GlobalMessageOptions, 'title'>> {
  id: number
  description?: string
  tone: GlobalMessageTone
  duration?: number
  actionLabel?: string
  actionNode?: React.ReactNode
  showClose: boolean
  onAction?: () => void
  onClose?: () => void
}

const GlobalMessageContext = createContext<GlobalMessageApi | null>(null)

function getToneIcon(tone: GlobalMessageTone): React.ReactNode {
  switch (tone) {
    case 'success':
      return <CheckCircleIcon size={18} weight="fill" />
    case 'info':
      return <InfoIcon size={18} weight="fill" />
    case 'warning':
      return <WarningCircleIcon size={18} weight="fill" />
    case 'error':
    default:
      return <XCircleIcon size={18} weight="fill" />
  }
}

export function GlobalMessageProvider({
  children,
}: {
  children: React.ReactNode
}): React.ReactElement {
  const { t } = useI18n()
  const [notice, setNotice] = useState<GlobalMessageState | null>(null)

  const clear = useCallback((): void => {
    setNotice(null)
  }, [])

  const handleClose = useCallback((): void => {
    setNotice((current) => {
      current?.onClose?.()
      return null
    })
  }, [])

  const open = useCallback((options: GlobalMessageOptions): void => {
    setNotice({
      id: Date.now() + Math.random(),
      title: options.title,
      description: options.description,
      tone: options.tone ?? 'info',
      duration: options.duration,
      actionLabel: options.actionLabel,
      actionNode: options.actionNode,
      showClose: options.showClose ?? true,
      onAction: options.onAction,
      onClose: options.onClose,
    })
  }, [])

  const api = useMemo<GlobalMessageApi>(
    () => ({
      open,
      success: (options) => open({ ...options, tone: 'success' }),
      info: (options) => open({ ...options, tone: 'info' }),
      warning: (options) => open({ ...options, tone: 'warning' }),
      error: (options) => open({ ...options, tone: 'error' }),
      clear,
    }),
    [clear, open]
  )

  return (
    <GlobalMessageContext.Provider value={api}>
      {children}
      <ToastPrimitive.Provider duration={notice?.duration ?? 5000} swipeDirection="up">
        {notice && (
          <ToastPrimitive.Root
            key={notice.id}
            defaultOpen
            duration={notice.duration ?? 5000}
            onOpenChange={(open) => {
              if (!open) {
                handleClose()
              }
            }}
            className={StyleUtils.cx(
              styles.root,
              styles.sizeDefault,
              notice.tone === 'error' && styles.error,
              notice.tone === 'warning' && styles.warning,
              notice.tone === 'success' && styles.success,
              notice.tone === 'info' && styles.info
            )}
          >
            <div className={styles.icon}>{getToneIcon(notice.tone)}</div>
            <div className={styles.body}>
              <ToastPrimitive.Title className={styles.title}>{notice.title}</ToastPrimitive.Title>
              {!!notice.description && (
                <ToastPrimitive.Description className={styles.description}>
                  {notice.description}
                </ToastPrimitive.Description>
              )}
              {!!notice.actionNode && <div className={styles.action}>{notice.actionNode}</div>}
              {!notice.actionNode && !!notice.actionLabel && !!notice.onAction && (
                <ToastPrimitive.Action asChild altText={notice.actionLabel}>
                  <Button
                    size="sm"
                    variant="outline"
                    className={styles.actionButton}
                    onClick={notice.onAction}
                  >
                    {notice.actionLabel}
                  </Button>
                </ToastPrimitive.Action>
              )}
            </div>

            {notice.showClose && (
              <ToastPrimitive.Close asChild>
                <IconButton
                  label={t('common.closeNotification')}
                  size="icon-sm"
                  className={styles.closeButton}
                >
                  <XIcon size={16} />
                </IconButton>
              </ToastPrimitive.Close>
            )}
          </ToastPrimitive.Root>
        )}

        <ToastPrimitive.Viewport
          className={StyleUtils.cx(styles.viewport, styles.viewportTopRight)}
        />
      </ToastPrimitive.Provider>
    </GlobalMessageContext.Provider>
  )
}

export function useGlobalMessage(): GlobalMessageApi {
  const context = useContext(GlobalMessageContext)
  if (!context) {
    throw new Error('useGlobalMessage must be used within GlobalMessageProvider')
  }

  return context
}
