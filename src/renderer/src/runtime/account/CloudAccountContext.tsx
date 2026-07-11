import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { AppError } from '@velaros/core/error'

import { rendererIpc, rendererIpcAvailable } from '@/ipc'

import {
  type AccountBenefitsSnapshot,
  type CloudAccountBridge,
  CloudAccountPreviewBenefits,
  CloudAccountPreviewQueryKey,
  CloudAccountPreviewSnapshot,
  type CloudAccountState,
  type FeedbackSubmission,
  type RedeemCodeResult,
} from './cloudAccountModel'

interface CloudAccountContextValue {
  readonly state: CloudAccountState
  readonly refresh: () => Promise<void>
  readonly signIn: (email: string, password: string) => Promise<void>
  readonly signInWithGoogle: () => Promise<void>
  readonly signOut: () => Promise<void>
  readonly submitFeedback: (input: FeedbackSubmission) => Promise<{ readonly id: string }>
  readonly getBenefits: () => Promise<AccountBenefitsSnapshot>
  readonly redeemCode: (code: string) => Promise<RedeemCodeResult>
}

interface CloudAccountBridgeWindow {
  readonly velarosCloudAccount?: CloudAccountBridge
}

const CloudAccountContext = createContext<Nullable<CloudAccountContextValue>>(null)

function readCloudAccountBridge(): CloudAccountBridge | undefined {
  const injected = (window as unknown as CloudAccountBridgeWindow).velarosCloudAccount
  if (injected) return injected
  if (!rendererIpcAvailable) return undefined

  const unwrap = async <T,>(
    result: Promise<{ ok: boolean; data?: T; error?: unknown }>
  ): Promise<T> => {
    const resolved = await result
    if (resolved.ok) return resolved.data as T
    throw AppError.from(resolved.error)
  }
  return {
    signIn: (email, password) =>
      unwrap(rendererIpc.app.account.signInCloudAccount({ email, password })),
    signInWithGoogle: () => unwrap(rendererIpc.app.account.signInCloudAccountWithGoogle()),
    getSnapshot: () => unwrap(rendererIpc.app.account.getCloudAccountSnapshot()),
    getBenefits: () => unwrap(rendererIpc.app.account.getCloudAccountBenefits()),
    redeemCode: (code) => unwrap(rendererIpc.app.account.redeemCloudAccountCode(code)),
    signOut: () => unwrap(rendererIpc.app.account.signOutCloudAccount()),
    submitFeedback: (input) =>
      unwrap(
        rendererIpc.app.account.submitCloudAccountFeedback({
          ...input,
          images: input.images.map((image) => ({ ...image, bytes: image.bytes.slice() })),
        })
      ),
  }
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
      setState(
        error instanceof AppError && error.code === 'AUTH'
          ? { status: 'signed-out' }
          : { status: 'error' }
      )
    }
  }, [previewEnabled])

  const signIn = useCallback(async (email: string, password: string): Promise<void> => {
    const bridge = readCloudAccountBridge()
    if (!bridge) throw new AppError('NETWORK', 'VelarOS 账户服务不可用。')
    setState({ status: 'loading' })
    try {
      const snapshot = await bridge.signIn(email, password)
      setState({ status: 'ready', snapshot, isPreview: false })
    } catch (error) {
      setState({ status: 'signed-out' })
      throw error
    }
  }, [])

  const signInWithGoogle = useCallback(async (): Promise<void> => {
    const bridge = readCloudAccountBridge()
    if (!bridge) throw new AppError('NETWORK', 'VelarOS 账户服务不可用。')
    setState({ status: 'loading' })
    try {
      const snapshot = await bridge.signInWithGoogle()
      setState({ status: 'ready', snapshot, isPreview: false })
    } catch (error) {
      setState({ status: 'signed-out' })
      throw error
    }
  }, [])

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

  const submitFeedback = useCallback(
    async (input: FeedbackSubmission): Promise<{ readonly id: string }> => {
      if (previewEnabled) return { id: 'preview-feedback' }

      const bridge = readCloudAccountBridge()
      if (!bridge) {
        throw new AppError('NETWORK', '请先登录 VelarOS，再提交反馈。')
      }
      return bridge.submitFeedback(input)
    },
    [previewEnabled]
  )

  const getBenefits = useCallback(async (): Promise<AccountBenefitsSnapshot> => {
    if (previewEnabled) return CloudAccountPreviewBenefits
    const bridge = readCloudAccountBridge()
    if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS。')
    return bridge.getBenefits()
  }, [previewEnabled])

  const redeemCode = useCallback(
    async (code: string): Promise<RedeemCodeResult> => {
      if (previewEnabled) return { redeemed: true, softwareDays: 30, modelCreditMicros: 0 }
      const bridge = readCloudAccountBridge()
      if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS。')
      return bridge.redeemCode(code)
    },
    [previewEnabled]
  )

  useEffect((): void => {
    void refresh()
  }, [refresh])

  const value: CloudAccountContextValue = {
    state,
    refresh,
    signIn,
    signInWithGoogle,
    signOut,
    submitFeedback,
    getBenefits,
    redeemCode,
  }

  return <CloudAccountContext.Provider value={value}>{children}</CloudAccountContext.Provider>
}

export function useCloudAccount(): CloudAccountContextValue {
  const value = useContext(CloudAccountContext)
  if (!value) {
    throw new AppError('INVARIANT', 'useCloudAccount 必须在 CloudAccountProvider 内使用。')
  }
  return value
}
