import { useEffect, useState } from 'react'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useMemoizedFn } from '@hooks/generic'

interface RemoteHostSettingsViewModel {
  readonly enabled: boolean
  readonly enableDisabled: boolean
  readonly label: string
  readonly url: string
  readonly pairingCode: string
  readonly setLabel: (value: string) => void
  readonly setUrl: (value: string) => void
  readonly setPairingCode: (value: string) => void
  readonly setEnabled: (enabled: boolean) => void
  readonly saveLabel: () => void
  readonly saveUrl: () => void
  readonly savePairingCode: () => void
}

/** Remote Host 设置的本地草稿与持久化边界。 */
export function useRemoteHostSettings(): RemoteHostSettingsViewModel {
  const {
    remoteHost: { config, setConfig },
  } = useAppConfig()
  const [label, setLabel] = useState(config.label)
  const [url, setUrl] = useState(config.url)
  const [pairingCode, setPairingCode] = useState(config.pairingCode)

  useEffect(() => setLabel(config.label), [config.label])
  useEffect(() => setUrl(config.url), [config.url])
  useEffect(() => setPairingCode(config.pairingCode), [config.pairingCode])

  const setEnabled = useMemoizedFn((enabled: boolean): void => {
    void setConfig({ enabled, label, url, pairingCode })
  })
  const saveLabel = useMemoizedFn((): void => {
    void setConfig({ label })
  })
  const saveUrl = useMemoizedFn((): void => {
    void setConfig({ url })
  })
  const savePairingCode = useMemoizedFn((): void => {
    void setConfig({ pairingCode })
  })

  return {
    enabled: config.enabled,
    enableDisabled: !config.enabled && !url.trim(),
    label,
    url,
    pairingCode,
    setLabel,
    setUrl,
    setPairingCode,
    setEnabled,
    saveLabel,
    saveUrl,
    savePairingCode,
  }
}
