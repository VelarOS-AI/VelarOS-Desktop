import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router-dom'

import { AppError } from '@velaros/core/error'
import {
  CloudAccountPreviewQueryKey,
  CloudAccountPreviewSnapshot,
  type CloudAccountBridge,
  type CloudAccountState,
} from './cloudAccountModel'

interface CloudAccountContextValue {
  readonly state: CloudAccountState
  readonly refresh: () => Promise<void>
  readonly signOut: () => Promise<void>
}

interface CloudAccountBridgeWindow {
  readonly velarosCloudAccount?: CloudAccountBridge
}

const CloudAccountContext = createContext<Nullable<CloudAccountContextValue>>(null)

function readCloudAccountBridge(): CloudAccountBridge | undefined {
  return (window as unknown as CloudAccountBridgeWindow).velarosCloudAccount
}

export function CloudAccountProvider({
  children,
}: {
  readonly children: ReactNode
}): React.JSX.Element {
  const location = useLocation()
  const [state, setState] = useState<CloudAccountState>({ status: 'loading' })
  const previewEnabled =
    import.meta.env.DEV &&
    new URLSearchParams(location.search).get(CloudAccountPreviewQueryKey) === 'active'

  const refresh = useCallback(async (): Promise<void> => {
    if (previewEnabled) {
      setState({ status: 'ready', snapshot: CloudAccountPreviewSnapshot, isPreview: true })
      return
    }

    const bridge = readCloudAccountBridge()
    if (!bridge) {
      setState({ status: 'signed-out' })
      return
    }

    setState({ status: 'loading' })
    try {
      const snapshot = await bridge.getSnapshot()
      setState({ status: 'ready', snapshot, isPreview: false })
    } catch (error) {
      Log.tag('cloud-account').warn('Failed to load the cloud account snapshot', error)
      setState({ status: 'error' })
    }
  }, [previewEnabled])

  const signOut = useCallback(async (): Promise<void> => {
    const bridge = readCloudAccountBridge()
    if (bridge && !previewEnabled) {
      try {
        await bridge.signOut()
      } catch (error) {
        Log.tag('cloud-account').warn('Failed to sign out of the cloud account', error)
        setState({ status: 'error' })
        return
      }
    }
    setState({ status: 'signed-out' })
  }, [previewEnabled])

  useEffect((): void => {
    void refresh()
  }, [refresh])

  const value: CloudAccountContextValue = { state, refresh, signOut }

  return <CloudAccountContext.Provider value={value}>{children}</CloudAccountContext.Provider>
}

export function useCloudAccount(): CloudAccountContextValue {
  const value = useContext(CloudAccountContext)
  if (!value) {
    throw new AppError('INVARIANT', 'useCloudAccount 必须在 CloudAccountProvider 内使用。')
  }
  return value
}
