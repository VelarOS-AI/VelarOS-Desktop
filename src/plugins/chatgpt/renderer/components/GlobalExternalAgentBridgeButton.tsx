import { type ReactElement, useEffect, useState } from 'react'
import {
  CheckCircleIcon,
  CopyIcon,
  FolderOpenIcon,
  PlugsConnectedIcon,
  PlugsIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import type { ExternalAgentBridgeStatus } from '@velaros/ipc'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { isChatGptPluginUiVisible } from '../chatGptPluginUiVisibility.pure'

import styles from '../styles/GlobalExternalAgentBridgeButton.module.css'

const GlobalBridgeStatusSessionId = 'velaros:global-chatgpt-plugin'

export function GlobalExternalAgentBridgeButton(): Nullable<ReactElement> {
  const appResourcePlugins = useAppResourcePluginAvailabilitySnapshot()

  if (!isChatGptPluginUiVisible(appResourcePlugins.availableIds.has('chatgpt'))) return null

  return <ActiveGlobalExternalAgentBridgeButton />
}

function ActiveGlobalExternalAgentBridgeButton(): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Nullable<ExternalAgentBridgeStatus>>(null)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [actionError, setActionError] = useState<Nullable<string>>(null)
  const [now, setNow] = useState(Date.now())
  const timers = useTimerScope('GlobalExternalAgentBridgeButton')

  const refresh = useMemoizedFn(async (): Promise<void> => {
    const result = await rendererIpc.chat.externalAgent.getExternalAgentBridgeStatus({
      sessionId: GlobalBridgeStatusSessionId,
    })
    if (result.ok) {
      setStatus(result.data)
      return
    }
    setActionError(result.error.message)
  })

  useEffect(() => {
    void refresh()
    return rendererIpc.chat.externalAgent.onExternalAgentBridgeEvent((event) => {
      if (
        event.type === 'status-changed' &&
        (event.scope === 'device' || event.sessionId === GlobalBridgeStatusSessionId)
      )
        void refresh()
    })
  }, [refresh])

  useEffect(() => {
    if (!open || !status?.pairingExpiresAt) return
    setNow(Date.now())
    const timer = timers.every(1000, () => setNow(Date.now()))
    return () => {
      timer.cancel()
    }
  }, [open, status?.pairingExpiresAt, timers])

  const startPairing = async (): Promise<void> => {
    setLoading(true)
    setActionError(null)
    setCopied(false)
    try {
      const result = await rendererIpc.chat.externalAgent.startExternalAgentBridgePairing({
        scope: 'device',
      })
      if (result.ok) setStatus(result.data)
      else setActionError(result.error.message)
    } finally {
      setLoading(false)
    }
  }

  const disconnect = async (): Promise<void> => {
    setLoading(true)
    setActionError(null)
    try {
      const result = await rendererIpc.chat.externalAgent.disconnectExternalAgentBridge({
        scope: 'device',
      })
      if (result.ok) setStatus(result.data)
      else setActionError(result.error.message)
    } finally {
      setLoading(false)
    }
  }

  const paired = !!status?.binding
  const connected = paired && status?.phase === 'connected'
  const spinning = loading
  const pairingCode = status?.pairingCode
  const pairingSeconds = status?.pairingExpiresAt
    ? Math.max(0, Math.ceil((status.pairingExpiresAt - now) / 1000))
    : 0

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <IconButton
          size="icon-sm"
          label={t('chat.externalAgentBridgeLabel')}
          title={
            connected
              ? t('chat.externalAgentBridgeConnectedTitle')
              : t('chat.externalAgentBridgeConnectTitle')
          }
          onClick={() => setOpen((value) => !value)}
          style={{
            color: connected
              ? 'var(--color-success, #22a06b)'
              : paired
                ? 'var(--color-danger, #d92d20)'
                : undefined,
          }}
        >
          {spinning ? (
            <SpinnerGapIcon size={16} className={styles.spinner} />
          ) : connected ? (
            <PlugsConnectedIcon size={16} weight="fill" />
          ) : (
            <PlugsIcon size={16} weight={paired ? 'bold' : 'regular'} />
          )}
        </IconButton>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        side="top"
        sideOffset={8}
        viewportPadding={10}
        widthStrategy="content"
        className={styles.popover}
      >
        <div className={styles.card}>
          <strong>{t('chat.externalAgentBridgeTitle')}</strong>

          {status?.extensionRoot && !paired && (
            <div style={{ display: 'grid', gap: 6 }}>
              <div style={{ fontSize: 12, opacity: 0.72 }}>
                {t('chat.externalAgentBridgeFirstUse')}
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void rendererIpc.system.revealPath(
                    GlobalBridgeStatusSessionId,
                    status.extensionRoot!
                  )
                }}
              >
                <FolderOpenIcon size={15} />
                {t('chat.externalAgentBridgeLocateExtension')}
              </Button>
            </div>
          )}

          {connected ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <CheckCircleIcon size={18} color="#22a06b" weight="fill" />
                <span>
                  {t('chat.externalAgentBridgeConnected', {
                    model: status?.binding?.modelLabel || 'ChatGPT Web',
                  })}
                </span>
              </div>
              <Button size="sm" variant="outline" disabled={loading} onClick={disconnect}>
                {t('chat.externalAgentBridgeDisconnect')}
              </Button>
            </>
          ) : pairingCode ? (
            <>
              <div style={{ fontSize: 12, opacity: 0.72 }}>
                {t('chat.externalAgentBridgePairPrompt')}
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(pairingCode)
                    .then(() => setCopied(true))
                    .catch(() => setActionError(t('chat.externalAgentBridgeCopyFailed')))
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  padding: 10,
                  border: '1px solid var(--color-border, #d9d9d9)',
                  borderRadius: 8,
                  background: 'transparent',
                  fontSize: 24,
                  fontWeight: 700,
                  letterSpacing: 5,
                  cursor: 'pointer',
                }}
              >
                {pairingCode}
                <CopyIcon size={15} />
              </button>
              <span style={{ fontSize: 12, opacity: 0.72 }}>
                {t('chat.externalAgentBridgePairExpires', { seconds: pairingSeconds })}
              </span>
              {copied && (
                <span style={{ fontSize: 12, color: '#22a06b' }}>
                  {t('chat.externalAgentBridgeCopied')}
                </span>
              )}
              <Button size="sm" variant="outline" disabled={loading} onClick={disconnect}>
                {t('chat.externalAgentBridgeCancelPairing')}
              </Button>
            </>
          ) : (
            <>
              {paired && (
                <div style={{ fontSize: 12, color: 'var(--color-danger, #d92d20)' }}>
                  {t('chat.externalAgentBridgeDisconnected')}
                </div>
              )}
              <Button size="sm" disabled={loading} onClick={startPairing}>
                {t(
                  paired ? 'chat.externalAgentBridgeRepair' : 'chat.externalAgentBridgeGenerateCode'
                )}
              </Button>
            </>
          )}

          {(actionError || status?.error) && (
            <div style={{ fontSize: 12, color: 'var(--color-danger, #d92d20)' }}>
              {actionError || status?.error}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
