import { type ReactElement, useEffect, useState } from 'react'
import {
  CheckCircleIcon,
  CopyIcon,
  FolderOpenIcon,
  PlugsConnectedIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'

import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ExternalAgentBridgeStatus } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros/ui/primitives/overlays/Popover'

import { useAvailableAppResourcePluginIds } from '@hooks/app/useAppResourcePluginAvailability'
import { useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

interface ExternalAgentBridgeButtonProps {
  sessionId: string
  workspaceSpace: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  browserSiteUrl: Nullable<string>
  remoteProviderSelected: boolean
}

const cardStyle = {
  display: 'grid',
  gap: 12,
  width: 300,
  padding: 4,
} as const

export function ExternalAgentBridgeButton({
  sessionId,
  workspaceSpace,
  workspaceRoot,
  browserSiteUrl,
  remoteProviderSelected,
}: ExternalAgentBridgeButtonProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const availablePlugins = useAvailableAppResourcePluginIds()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Nullable<ExternalAgentBridgeStatus>>(null)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [actionError, setActionError] = useState<Nullable<string>>(null)
  const [now, setNow] = useState(Date.now())
  const pluginAvailable = availablePlugins.has('web-agent-bridge')

  const refresh = useMemoizedFn(async (): Promise<void> => {
    const result = await rendererIpc.chat.externalAgent.getExternalAgentBridgeStatus({ sessionId })
    if (result.ok) {
      setStatus(result.data)
      return
    }
    setActionError(result.error.message)
  })

  useEffect(() => {
    if (!pluginAvailable) return
    void refresh()
    return rendererIpc.chat.externalAgent.onExternalAgentBridgeEvent((event) => {
      if (event.type === 'status-changed' && event.status.sessionId === sessionId)
        setStatus(event.status)
    })
  }, [pluginAvailable, refresh, sessionId])

  useEffect(() => {
    if (!open || !status?.pairingExpiresAt) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open, status?.pairingExpiresAt])

  if (!pluginAvailable || !remoteProviderSelected) return null

  const startPairing = async (): Promise<void> => {
    setLoading(true)
    setActionError(null)
    setCopied(false)
    try {
      const result = await rendererIpc.chat.externalAgent.startExternalAgentBridgePairing({
        sessionId,
        workspaceSpace,
        workspaceRoot,
        browserSiteUrl,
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
        sessionId,
      })
      if (result.ok) setStatus(result.data)
      else setActionError(result.error.message)
    } finally {
      setLoading(false)
    }
  }

  const connected = Boolean(status?.binding)
  const busy = status?.phase === 'busy'
  const reconnecting = status?.phase === 'reconnecting'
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
          style={{ color: connected ? 'var(--color-success, #22a06b)' : undefined }}
        >
          {loading || busy || reconnecting ? (
            <SpinnerGapIcon size={16} className="spin" />
          ) : (
            <PlugsConnectedIcon size={16} weight={connected ? 'fill' : 'regular'} />
          )}
        </IconButton>
      </PopoverAnchor>
      <PopoverContent align="start" sideOffset={8} widthStrategy="content">
        <div style={cardStyle}>
          <div>
            <strong>{t('chat.externalAgentBridgeTitle')}</strong>
            <div style={{ marginTop: 4, fontSize: 12, opacity: 0.72 }}>
              {t('chat.externalAgentBridgeDescription')}
            </div>
          </div>

          {status?.extensionRoot && !connected && (
            <div style={{ display: 'grid', gap: 6 }}>
              <div style={{ fontSize: 12, opacity: 0.72 }}>
                {t('chat.externalAgentBridgeFirstUse')}
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void rendererIpc.workspace.revealPath(sessionId, status.extensionRoot!)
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
              {busy && (
                <div style={{ fontSize: 12, opacity: 0.72 }}>
                  {t('chat.externalAgentBridgeBusy')}
                </div>
              )}
              {reconnecting && (
                <div style={{ fontSize: 12, opacity: 0.72 }}>
                  {t('chat.externalAgentBridgeReconnecting')}
                </div>
              )}
              <Button size="sm" variant="outline" disabled={loading || busy} onClick={disconnect}>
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
            <Button size="sm" disabled={loading} onClick={startPairing}>
              {t('chat.externalAgentBridgeGenerateCode')}
            </Button>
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
