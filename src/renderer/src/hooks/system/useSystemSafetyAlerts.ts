import { useCallback, useEffect, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type {
  SystemSafetyAlertActionId,
  SystemSafetyAlertEvent,
  SystemSafetyChatMessageResult,
  SystemSafetyChatTurn,
} from '@velaros/core/types'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { rendererIpc } from '@/ipc'

export interface UseSystemSafetyAlertsReturn {
  activeAlert: Nullable<SystemSafetyAlertEvent>
  pendingActionId: Nullable<SystemSafetyAlertActionId>
  pendingSafetyChat: boolean
  dismissAlert: (alertId: string) => void
  resolveAlertAction: (
    alert: SystemSafetyAlertEvent,
    actionId: SystemSafetyAlertActionId,
    userInput?: string
  ) => Promise<void>
  sendSafetyChatMessage: (
    alert: SystemSafetyAlertEvent,
    message: string,
    history: SystemSafetyChatTurn[]
  ) => Promise<SystemSafetyChatMessageResult>
}

export function useSystemSafetyAlerts(): UseSystemSafetyAlertsReturn {
  const message = useGlobalMessage()
  const [alerts, setAlerts] = useState<SystemSafetyAlertEvent[]>([])
  const [pendingActionId, setPendingActionId] = useState<Nullable<SystemSafetyAlertActionId>>(null)
  const [pendingSafetyChat, setPendingSafetyChat] = useState(false)

  useEffect(
    () =>
      rendererIpc.chat.onSystemSafetyAlert((alert) => {
        setAlerts((current) => [
          alert,
          ...current.filter((item) => item.id !== alert.id),
        ].slice(0, 4))
      }),
    []
  )

  const dismissAlert = useCallback((alertId: string): void => {
    setAlerts((current) => current.filter((alert) => alert.id !== alertId))
  }, [])

  const resolveAlertAction = useCallback(
    async (
      alert: SystemSafetyAlertEvent,
      actionId: SystemSafetyAlertActionId,
      userInput?: string
    ): Promise<void> => {
      setPendingActionId(actionId)

      try {
        const result = Result.unwrap(
          await rendererIpc.chat.applySystemSafetyAction({
            alertId: alert.id,
            sessionId: alert.sessionId,
            actionId,
            userInput,
          })
        )

        message.info({
          title: result.message,
          showClose: true,
        })
        dismissAlert(alert.id)
      } catch (error) {
        message.error({
          title: AppError.from(error, 'IPC').message,
          showClose: true,
        })
      } finally {
        setPendingActionId(null)
      }
    },
    [dismissAlert, message]
  )

  const sendSafetyChatMessage = useCallback(
    async (
      alert: SystemSafetyAlertEvent,
      chatMessage: string,
      history: SystemSafetyChatTurn[]
    ): Promise<SystemSafetyChatMessageResult> => {
      setPendingSafetyChat(true)

      try {
        return Result.unwrap(
          await rendererIpc.chat.sendSystemSafetyChatMessage({
            alertId: alert.id,
            sessionId: alert.sessionId,
            message: chatMessage,
            history,
          })
        )
      } catch (error) {
        message.error({
          title: AppError.from(error, 'IPC').message,
          showClose: true,
        })
        throw error
      } finally {
        setPendingSafetyChat(false)
      }
    },
    [message]
  )

  return {
    activeAlert: toNullable(alerts[0]),
    pendingActionId,
    pendingSafetyChat,
    dismissAlert,
    resolveAlertAction,
    sendSafetyChatMessage,
  }
}
