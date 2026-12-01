import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  type CloudAccountPageTarget,
  type CloudAccountRewardsSnapshot,
  type CloudFeedbackSubmission,
  type CloudManagedModelConfig,
  type CloudWebsitePageTarget,
} from '@velaros/ipc'
import { useLocation } from 'react-router-dom'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { areCloudAccountSnapshotsEqual } from '@shared/CloudAccountSnapshot'
import { CloudSignInDialog } from '@/components/shell/sidebar/CloudSignInDialog'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

import {
  CloudAccountPreviewQueryKey,
  CloudAccountPreviewRewards,
  CloudAccountPreviewSnapshot,
  type CloudAccountState,
  type CloudFeatureAccess,
  getAuthorizedCloudManagedModels,
  resolveCloudFeatureAccess,
} from './cloudAccountModel'

interface CloudAccountContextValue {
  readonly state: CloudAccountState
  readonly refresh: () => Promise<Nullable<CloudAccountState>>
  readonly signIn: (email: string, password: string) => Promise<void>
  readonly signInWithGoogle: () => Promise<void>
  readonly signOut: () => Promise<void>
  /** 账号能力按需请求登录；取消后不得继续此前的操作。 */
  readonly requestSignIn: () => Promise<boolean>
  readonly submitFeedback: (input: CloudFeedbackSubmission) => Promise<{ readonly id: string }>
  readonly getRewards: () => Promise<CloudAccountRewardsSnapshot>
  readonly updateManagedModelSelection: (model: string) => Promise<void>
  readonly openWebsitePage: (target: CloudWebsitePageTarget) => Promise<void>
  readonly openAccountPage: (target: CloudAccountPageTarget) => Promise<void>
}

interface SignInRequest {
  readonly promise: Promise<boolean>
  readonly resolve: (signedIn: boolean) => void
}

type AccountMutation =
  | { readonly kind: 'sign-in'; snapshotReceived: boolean }
  | { readonly kind: 'sign-out' }

const CloudAccountContext = createContext<Nullable<CloudAccountContextValue>>(null)
const DesktopSessionHeartbeatMs = 60_000

export function CloudAccountProvider({
  children,
}: {
  readonly children: ReactNode
}): React.JSX.Element {
  const location = useLocation()
  const heartbeatTimers = useTimerScope('CloudAccountProvider.sessionHeartbeat')
  const [state, setState] = useState<CloudAccountState>({ status: 'loading' })
  const [signInDialogOpen, setSignInDialogOpen] = useState(false)
  // 异步回调和同一事件轮次内的请求读同步真值；React state 只是这份值的展示投影。
  const stateRef = useRef(state)
  const mounted = useRef(true)
  const readEpoch = useRef(0)
  const mutationRef = useRef<Nullable<AccountMutation>>(null)
  const pendingSignInRef = useRef<Nullable<SignInRequest>>(null)
  const previewEnabled =
    import.meta.env.DEV &&
    new URLSearchParams(location.search).get(CloudAccountPreviewQueryKey) === 'active'

  const publishState = useCallback((next: CloudAccountState): void => {
    if (!mounted.current) return
    const previous = stateRef.current
    stateRef.current = next
    if (
      previous.status === 'ready' &&
      next.status === 'ready' &&
      previous.isPreview === next.isPreview &&
      areCloudAccountSnapshotsEqual(previous.snapshot, next.snapshot)
    )
      return
    setState(next)
  }, [])

  const settleSignInRequest = useCallback(
    (request: Nullable<SignInRequest>, signedIn: boolean): void => {
      if (!request || pendingSignInRef.current !== request) return
      pendingSignInRef.current = null
      request.resolve(signedIn)
      if (mounted.current) setSignInDialogOpen(false)
    },
    []
  )

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      readEpoch.current += 1
      mutationRef.current = null
      settleSignInRequest(pendingSignInRef.current, false)
    }
  }, [settleSignInRequest])

  const refresh = useCallback(async (): Promise<Nullable<CloudAccountState>> => {
    if (!mounted.current || mutationRef.current?.kind === 'sign-out') return null
    const epoch = ++readEpoch.current
    const request = pendingSignInRef.current
    const accept = (next: CloudAccountState): CloudAccountState => {
      publishState(next)
      if (request && pendingSignInRef.current === request) {
        if (next.status === 'ready') settleSignInRequest(request, true)
        else setSignInDialogOpen(true)
      }
      return next
    }
    if (previewEnabled)
      return accept({ status: 'ready', snapshot: CloudAccountPreviewSnapshot, isPreview: true })
    if (!rendererIpcAvailable) return accept({ status: 'signed-out' })

    try {
      const snapshot = Result.unwrap(await rendererIpc.app.account.getCloudAccountSnapshot())
      if (!mounted.current || readEpoch.current !== epoch) return null
      return accept({ status: 'ready', snapshot, isPreview: false })
    } catch (error) {
      if (!mounted.current || readEpoch.current !== epoch) return null
      // Main 已撤销旧会话请求；这不是当前账号的网络失败，也不能据此确认登录。
      if (error instanceof AppError && error.code === 'STALE_SESSION') {
        if (stateRef.current.status === 'loading') publishState({ status: 'signed-out' })
        settleSignInRequest(request, false)
        return null
      }
      Log.tag('cloud-account').warn('Failed to load the cloud account snapshot', error)
      return accept(authenticationFailureState(error) ?? { status: 'local-only' })
    }
  }, [previewEnabled, publishState, settleSignInRequest])

  const performSignIn = useCallback(
    async (
      operation: () => ReturnType<typeof rendererIpc.app.account.signInCloudAccount>
    ): Promise<void> => {
      if (!rendererIpcAvailable) throw new AppError('NETWORK', 'VelarOS 账户服务不可用。')
      const mutation: AccountMutation = { kind: 'sign-in', snapshotReceived: false }
      const request = pendingSignInRef.current
      mutationRef.current = mutation
      readEpoch.current += 1
      try {
        const snapshot = Result.unwrap(await operation())
        if (!mounted.current || mutationRef.current !== mutation)
          throw new AppError('CANCELLED', '登录请求已被撤销。')
        // 本次登录通常先收到 Main 广播；不能再用较早的 IPC 回执覆盖该真值。
        if (!mutation.snapshotReceived) {
          readEpoch.current += 1
          publishState({ status: 'ready', snapshot, isPreview: false })
        }
        settleSignInRequest(request, stateRef.current.status === 'ready')
      } catch (error) {
        if (
          mounted.current &&
          mutationRef.current === mutation &&
          !mutation.snapshotReceived &&
          !(error instanceof AppError && error.code === 'STALE_SESSION')
        ) {
          readEpoch.current += 1
          publishState(authenticationFailureState(error) ?? { status: 'signed-out' })
        }
        throw error
      } finally {
        if (mutationRef.current === mutation) mutationRef.current = null
      }
    },
    [publishState, settleSignInRequest]
  )
  const signIn = useCallback(
    (email: string, password: string): Promise<void> =>
      performSignIn(() => rendererIpc.app.account.signInCloudAccount({ email, password })),
    [performSignIn]
  )
  const signInWithGoogle = useCallback(
    (): Promise<void> =>
      performSignIn(() => rendererIpc.app.account.signInCloudAccountWithGoogle({})),
    [performSignIn]
  )

  const signOut = useCallback(async (): Promise<void> => {
    const mutation: AccountMutation = { kind: 'sign-out' }
    mutationRef.current = mutation
    readEpoch.current += 1
    settleSignInRequest(pendingSignInRef.current, false)
    try {
      if (rendererIpcAvailable && !previewEnabled)
        Result.unwrap(await rendererIpc.app.account.signOutCloudAccount())
    } catch (error) {
      Log.tag('cloud-account').warn('Failed to sign out of the cloud account', error)
    } finally {
      if (mutationRef.current === mutation) {
        mutationRef.current = null
        readEpoch.current += 1
        publishState({ status: 'signed-out' })
      }
    }
  }, [previewEnabled, publishState, settleSignInRequest])

  const requestSignIn = useCallback((): Promise<boolean> => {
    if (!mounted.current || mutationRef.current?.kind === 'sign-out') return Promise.resolve(false)
    if (stateRef.current.status === 'ready') return Promise.resolve(true)
    if (pendingSignInRef.current) return pendingSignInRef.current.promise
    const request = Promise.withResolvers<boolean>()
    pendingSignInRef.current = request
    void refresh()
    return request.promise
  }, [refresh])

  const invokeAuthenticated = useCallback(
    async <T,>(operation: () => Promise<T>): Promise<T> => {
      const epoch = readEpoch.current
      try {
        return await operation()
      } catch (error) {
        const next = authenticationFailureState(error)
        if (next && mounted.current && readEpoch.current === epoch) {
          readEpoch.current += 1
          mutationRef.current = null
          publishState(next)
          settleSignInRequest(pendingSignInRef.current, false)
        }
        throw error
      }
    },
    [publishState, settleSignInRequest]
  )

  const submitFeedback = useCallback(
    async (input: CloudFeedbackSubmission): Promise<{ readonly id: string }> => {
      if (previewEnabled) return { id: 'preview-feedback' }
      if (!rendererIpcAvailable) throw new AppError('NETWORK', '请先登录 VelarOS，再提交反馈。')
      return invokeAuthenticated(async () =>
        Result.unwrap(
          await rendererIpc.app.account.submitCloudAccountFeedback({
            ...input,
            evidencePackage: {
              ...input.evidencePackage,
              bytes: input.evidencePackage.bytes.slice(),
            },
          })
        )
      )
    },
    [invokeAuthenticated, previewEnabled]
  )
  const getRewards = useCallback(async (): Promise<CloudAccountRewardsSnapshot> => {
    if (previewEnabled) return CloudAccountPreviewRewards
    if (!rendererIpcAvailable) throw new AppError('NETWORK', '请先登录 VelarOS。')
    return invokeAuthenticated(async () =>
      Result.unwrap(await rendererIpc.app.account.getCloudAccountRewards())
    )
  }, [invokeAuthenticated, previewEnabled])

  const updateManagedModelSelection = useCallback(
    async (model: string): Promise<void> => {
      if (previewEnabled) {
        const current = stateRef.current
        if (current.status === 'ready')
          publishState({
            ...current,
            snapshot: {
              ...current.snapshot,
              managedModels: current.snapshot.managedModels?.map((config) =>
                config.providerId === 'velaros'
                  ? { ...config, routePolicy: { ...config.routePolicy, selectedModel: model } }
                  : config
              ),
            },
          })
        return
      }
      if (!rendererIpcAvailable) throw new AppError('NETWORK', '请先登录 VelarOS。')
      const epoch = readEpoch.current
      const managedModel = await invokeAuthenticated(async () =>
        Result.unwrap(await rendererIpc.app.account.updateCloudManagedModelSelection(model))
      )
      if (!mounted.current || readEpoch.current !== epoch) return
      const current = stateRef.current
      if (current.status === 'ready')
        publishState({
          ...current,
          snapshot: {
            ...current.snapshot,
            managedModels: current.snapshot.managedModels?.map((config) =>
              config.providerId === managedModel.providerId ? managedModel : config
            ),
          },
        })
    },
    [invokeAuthenticated, previewEnabled, publishState]
  )

  const openWebsitePage = useCallback(async (target: CloudWebsitePageTarget): Promise<void> => {
    if (!rendererIpcAvailable) return
    try {
      Result.unwrap(await rendererIpc.app.account.openCloudWebsitePage(target))
    } catch (error) {
      Log.tag('cloud-account').warn('Failed to open the configured VelarOS website', error)
    }
  }, [])
  const openAccountPage = useCallback(
    async (target: CloudAccountPageTarget): Promise<void> => {
      if (previewEnabled) return
      if (!rendererIpcAvailable) throw new AppError('NETWORK', 'VelarOS 账户服务不可用。')
      try {
        Result.unwrap(await rendererIpc.app.account.openCloudAccountPage(target))
      } catch (error) {
        Log.tag('cloud-account').warn('Failed to open a VelarOS account page', error)
        throw error
      }
    },
    [previewEnabled]
  )

  useEffect(() => {
    if (previewEnabled || !rendererIpcAvailable) return
    const unsubscribeInvalidation = rendererIpc.app.account.onCloudAccountSessionInvalidated(
      (event) => {
        readEpoch.current += 1
        mutationRef.current = null
        publishState({ status: 'signed-out', reason: event.reason })
        settleSignInRequest(pendingSignInRef.current, false)
      }
    )
    const unsubscribeSnapshot = rendererIpc.app.account.onCloudAccountSnapshotChanged(
      (snapshot) => {
        readEpoch.current += 1
        const mutation = mutationRef.current
        if (mutation?.kind === 'sign-in') mutation.snapshotReceived = true
        publishState({ status: 'ready', snapshot, isPreview: false })
        settleSignInRequest(pendingSignInRef.current, true)
      }
    )
    return () => {
      unsubscribeInvalidation()
      unsubscribeSnapshot()
    }
  }, [previewEnabled, publishState, settleSignInRequest])

  useEffect(() => {
    mutationRef.current = null
    settleSignInRequest(pendingSignInRef.current, false)
    void refresh()
  }, [refresh, settleSignInRequest])

  // 焦点与心跳共用读取所有权和错误分类，不能各自覆盖账号状态。
  useEffect(() => {
    if (previewEnabled) return
    const handleFocus = (): void => {
      void refresh()
    }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [previewEnabled, refresh])

  useEffect(() => {
    if (previewEnabled || !rendererIpcAvailable || state.status !== 'ready') return
    let cancelled = false
    let timer: Nullable<ReturnType<typeof heartbeatTimers.after>> = null
    const schedule = (): void => {
      timer = heartbeatTimers.after(
        DesktopSessionHeartbeatMs,
        () => {
          void refresh().then(() => {
            if (!cancelled && stateRef.current.status === 'ready') schedule()
          })
        },
        { label: 'cloud-account.session-heartbeat' }
      )
    }
    schedule()
    return () => {
      cancelled = true
      timer?.cancel()
    }
  }, [heartbeatTimers, previewEnabled, refresh, state.status])

  const value = useMemo<CloudAccountContextValue>(
    () => ({
      state,
      refresh,
      signIn,
      signInWithGoogle,
      signOut,
      requestSignIn,
      submitFeedback,
      getRewards,
      updateManagedModelSelection,
      openWebsitePage,
      openAccountPage,
    }),
    [
      state,
      refresh,
      signIn,
      signInWithGoogle,
      signOut,
      requestSignIn,
      submitFeedback,
      getRewards,
      updateManagedModelSelection,
      openWebsitePage,
      openAccountPage,
    ]
  )
  const dialogRequest = pendingSignInRef.current
  return (
    <CloudAccountContext.Provider value={value}>
      {children}
      <CloudSignInDialog
        open={signInDialogOpen}
        signIn={signIn}
        signInWithGoogle={signInWithGoogle}
        openWebsitePage={openWebsitePage}
        onOpenChange={(open) => {
          if (!dialogRequest || pendingSignInRef.current !== dialogRequest) return
          if (open) setSignInDialogOpen(true)
          else settleSignInRequest(dialogRequest, false)
        }}
      />
    </CloudAccountContext.Provider>
  )
}

export function useCloudAccount(): CloudAccountContextValue {
  const value = useContext(CloudAccountContext)
  if (!value)
    throw new AppError('INVARIANT', 'useCloudAccount 必须在 CloudAccountProvider 内使用。')
  return value
}

export function useCloudFeatureAccess(): CloudFeatureAccess {
  const { state } = useCloudAccount()
  return useMemo(() => resolveCloudFeatureAccess(state), [state])
}

export function useCloudManagedModelConfigs(): readonly CloudManagedModelConfig[] {
  const { state } = useCloudAccount()
  return useMemo(
    () => (state.status === 'ready' ? getAuthorizedCloudManagedModels(state.snapshot) : []),
    [state]
  )
}

function authenticationFailureState(error: unknown): Nullable<CloudAccountState> {
  if (!(error instanceof AppError)) return null
  switch (error.code) {
    case 'DEVICE_REVOKED':
      return { status: 'signed-out', reason: 'device-revoked' }
    case 'SESSION_REPLACED':
      return { status: 'signed-out', reason: 'session-replaced' }
    case 'AUTH':
      return { status: 'signed-out' }
    default:
      return null
  }
}
