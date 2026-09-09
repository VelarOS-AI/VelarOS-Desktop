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
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { useLocation } from 'react-router-dom'

import type {
  CloudAccountPageTarget,
  CloudAccountRewardsSnapshot,
  CloudManagedModelProviderId,
} from '@velaros/ipc'
import type { CloudWebsitePageTarget } from '@velaros/ipc'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useTimerScope } from '@hooks/generic'
import { CloudSignInDialog } from '@/components/shell/sidebar/CloudSignInDialog'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

import {
  buildManagedModelLabelIndex,
  type CloudAccountBridge,
  CloudAccountPreviewQueryKey,
  CloudAccountPreviewRewards,
  CloudAccountPreviewSnapshot,
  type CloudAccountState,
  type CloudFeatureAccessSnapshot,
  type FeedbackSubmission,
  getAuthorizedCloudManagedModels,
  isVelarModelServiceAuthorized,
  type ManagedModelConfig,
  StandardCloudFeatureAccess,
} from './cloudAccountModel'
interface CloudFeatureAccess extends CloudFeatureAccessSnapshot {
  readonly resolved: boolean
  readonly managedModel: boolean
  readonly managedProviderIds: readonly CloudManagedModelProviderId[]
}

interface CloudAccountContextValue {
  readonly state: CloudAccountState
  readonly refresh: () => Promise<CloudAccountState>
  readonly signIn: (email: string, password: string) => Promise<void>
  readonly signInWithGoogle: () => Promise<void>
  readonly signOut: () => Promise<void>
  /** Velar 聊天等账号能力按需调用；外部引擎会话不经过这里。 */
  readonly requestSignIn: () => Promise<boolean>
  readonly submitFeedback: (input: FeedbackSubmission) => Promise<{ readonly id: string }>
  readonly getRewards: () => Promise<CloudAccountRewardsSnapshot>
  readonly updateManagedModelSelection: (model: string) => Promise<void>
  readonly openWebsitePage: (target: CloudWebsitePageTarget) => Promise<void>
  readonly openAccountPage: (target: CloudAccountPageTarget) => Promise<void>
}

declare global {
  interface Window {
    /** 外部注入的云账户桥（预览/测试宿主注入；缺席时回落 rendererIpc）。 */
    readonly velarosCloudAccount?: CloudAccountBridge
  }
}

const CloudAccountContext = createContext<Nullable<CloudAccountContextValue>>(null)
const DesktopSessionHeartbeatMs = 60_000

export function readCloudAccountBridge(): CloudAccountBridge | undefined {
  const injected = window.velarosCloudAccount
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
      unwrap(
        rendererIpc.app.account.signInCloudAccount({
          email,
          password,
        })
      ),
    signInWithGoogle: () => unwrap(rendererIpc.app.account.signInCloudAccountWithGoogle({})),
    getSnapshot: () => unwrap(rendererIpc.app.account.getCloudAccountSnapshot()),
    getRewards: () => unwrap(rendererIpc.app.account.getCloudAccountRewards()),
    getPublicModelCostCatalog: () => unwrap(rendererIpc.app.account.getPublicModelCostCatalog()),
    updateManagedModelSelection: (model) =>
      unwrap(rendererIpc.app.account.updateCloudManagedModelSelection(model)),
    signOut: () => unwrap(rendererIpc.app.account.signOutCloudAccount()),
    submitFeedback: (input) =>
      unwrap(
        rendererIpc.app.account.submitCloudAccountFeedback({
          ...input,
          evidencePackage: {
            ...input.evidencePackage,
            bytes: input.evidencePackage.bytes.slice(),
          },
        })
      ),
    openWebsitePage: (target) => unwrap(rendererIpc.app.account.openCloudWebsitePage(target)),
    openAccountPage: (target) => unwrap(rendererIpc.app.account.openCloudAccountPage(target)),
    onSessionInvalidated: (listener) =>
      rendererIpc.app.account.onCloudAccountSessionInvalidated(listener),
    onSnapshotChanged: (listener) =>
      rendererIpc.app.account.onCloudAccountSnapshotChanged(listener),
  }
}

export function CloudAccountProvider({
  children,
}: {
  readonly children: ReactNode
}): React.JSX.Element {
  const location = useLocation()
  const { advancedRuntime } = useAppConfig()
  const heartbeatTimers = useTimerScope('CloudAccountProvider.sessionHeartbeat')
  const [state, setState] = useState<CloudAccountState>({ status: 'loading' })
  const [signInDialogOpen, setSignInDialogOpen] = useState(false)
  const pendingSignInRef = useRef<
    Nullable<{
      readonly promise: Promise<boolean>
      readonly resolve: (signedIn: boolean) => void
    }>
  >(null)
  const previewEnabled =
    import.meta.env.DEV &&
    new URLSearchParams(location.search).get(CloudAccountPreviewQueryKey) === 'active'

  const refresh = useCallback(async (): Promise<CloudAccountState> => {
    if (previewEnabled) {
      const next: CloudAccountState = {
        status: 'ready',
        snapshot: CloudAccountPreviewSnapshot,
        isPreview: true,
      }
      setState(next)
      return next
    }

    const bridge = readCloudAccountBridge()
    if (!bridge) {
      const next: CloudAccountState = { status: 'signed-out' }
      setState(next)
      return next
    }

    setState((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    try {
      const snapshot = await bridge.getSnapshot()
      const next: CloudAccountState = { status: 'ready', snapshot, isPreview: false }
      setState(next)
      return next
    } catch (error) {
      Log.tag('cloud-account').warn('Failed to load the cloud account snapshot', error)
      const next: CloudAccountState =
        error instanceof AppError && error.code === 'DEVICE_REVOKED'
          ? { status: 'signed-out', reason: 'device-revoked' }
          : error instanceof AppError && error.code === 'SESSION_REPLACED'
            ? { status: 'signed-out', reason: 'session-replaced' }
            : error instanceof AppError && error.code === 'AUTH'
              ? { status: 'signed-out' }
              : { status: 'local-only' }
      setState(next)
      return next
    }
  }, [previewEnabled])

  const signIn = useCallback(async (email: string, password: string): Promise<void> => {
    const bridge = readCloudAccountBridge()
    if (!bridge) throw new AppError('NETWORK', 'VelarOS 账户服务不可用。')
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
        setState({ status: 'signed-out' })
        return
      }
    }
    setState({ status: 'signed-out' })
  }, [previewEnabled])

  const settleSignInRequest = useCallback((signedIn: boolean): void => {
    const pending = pendingSignInRef.current
    pendingSignInRef.current = null
    pending?.resolve(signedIn)
  }, [])

  const requestSignIn = useCallback((): Promise<boolean> => {
    if (state.status === 'ready') return Promise.resolve(true)
    if (pendingSignInRef.current) return pendingSignInRef.current.promise
    let resolveRequest: (signedIn: boolean) => void = () => undefined
    const promise = new Promise<boolean>((resolve) => {
      resolveRequest = resolve
    })
    pendingSignInRef.current = { promise, resolve: resolveRequest }
    void refresh().then((refreshed) => {
      if (refreshed.status === 'ready') {
        settleSignInRequest(true)
        return
      }
      setSignInDialogOpen(true)
    })
    return promise
  }, [refresh, settleSignInRequest, state.status])

  const invokeAuthenticated = useCallback(async <T,>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation()
    } catch (error) {
      if (error instanceof AppError && error.code === 'DEVICE_REVOKED') {
        setState({ status: 'signed-out', reason: 'device-revoked' })
      } else if (error instanceof AppError && error.code === 'SESSION_REPLACED') {
        setState({ status: 'signed-out', reason: 'session-replaced' })
      } else if (error instanceof AppError && error.code === 'AUTH') {
        setState({ status: 'signed-out' })
      }
      throw error
    }
  }, [])

  const submitFeedback = useCallback(
    async (input: FeedbackSubmission): Promise<{ readonly id: string }> => {
      if (previewEnabled) return { id: 'preview-feedback' }

      const bridge = readCloudAccountBridge()
      if (!bridge) {
        throw new AppError('NETWORK', '请先登录 VelarOS，再提交反馈。')
      }
      return invokeAuthenticated(() => bridge.submitFeedback(input))
    },
    [invokeAuthenticated, previewEnabled]
  )

  const getRewards = useCallback(async (): Promise<CloudAccountRewardsSnapshot> => {
    if (previewEnabled) return CloudAccountPreviewRewards
    const bridge = readCloudAccountBridge()
    if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS。')
    return invokeAuthenticated(() => bridge.getRewards())
  }, [invokeAuthenticated, previewEnabled])

  const updateManagedModelSelection = useCallback(
    async (model: string): Promise<void> => {
      if (previewEnabled) {
        setState((current) =>
          current.status === 'ready' && current.snapshot.managedModel
            ? {
                ...current,
                snapshot: {
                  ...current.snapshot,
                  managedModel: {
                    ...current.snapshot.managedModel,
                    routePolicy: {
                      ...current.snapshot.managedModel.routePolicy,
                      selectedModel: model,
                    },
                  },
                },
              }
            : current
        )
        return
      }
      const bridge = readCloudAccountBridge()
      if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS。')
      const managedModel = await invokeAuthenticated(() =>
        bridge.updateManagedModelSelection(model)
      )
      setState((current) =>
        current.status === 'ready'
          ? {
              ...current,
              snapshot: {
                ...current.snapshot,
                managedModel:
                  managedModel.providerId === 'velar'
                    ? managedModel
                    : current.snapshot.managedModel,
                managedModels: current.snapshot.managedModels?.map((config) =>
                  config.providerId === managedModel.providerId ? managedModel : config
                ),
              },
            }
          : current
      )
    },
    [invokeAuthenticated, previewEnabled]
  )

  const openWebsitePage = useCallback(async (target: CloudWebsitePageTarget): Promise<void> => {
    const bridge = readCloudAccountBridge()
    if (!bridge) return
    try {
      await bridge.openWebsitePage(target)
    } catch (error) {
      Log.tag('cloud-account').warn('Failed to open the configured VelarOS website', error)
    }
  }, [])

  const openAccountPage = useCallback(
    async (target: CloudAccountPageTarget): Promise<void> => {
      if (previewEnabled) return
      const bridge = readCloudAccountBridge()
      if (!bridge) {
        throw new AppError('NETWORK', 'VelarOS 账户服务不可用。')
      }
      try {
        await bridge.openAccountPage(target)
      } catch (error) {
        Log.tag('cloud-account').warn('Failed to open a VelarOS account page', error)
        throw error
      }
    },
    [previewEnabled]
  )

  const advancedRuntimeConfig = advancedRuntime.config
  const setAdvancedRuntimeConfig = advancedRuntime.setConfig
  useEffect((): void => {
    void refresh()
  }, [refresh])

  // 辅助窗口不能越过账号门禁：启动/退出登录时先收起，账号就绪后再按用户原有开关恢复。
  useEffect((): void => {}, [state.status])

  useEffect(() => {
    if (previewEnabled) return
    const bridge = readCloudAccountBridge()
    if (!bridge) return
    return bridge.onSessionInvalidated((event) => {
      setState({ status: 'signed-out', reason: event.reason })
    })
  }, [previewEnabled])

  useEffect(() => {
    if (previewEnabled) return
    const bridge = readCloudAccountBridge()
    if (!bridge?.onSnapshotChanged) return
    return bridge.onSnapshotChanged((snapshot) => {
      setState({ status: 'ready', snapshot, isPreview: false })
    })
  }, [previewEnabled])

  // 管理后台授权可能在应用运行期间变化；窗口重新获得焦点时立即取 Cloud 真值。
  useEffect(() => {
    if (previewEnabled) return
    const handleFocus = (): void => {
      void refresh()
    }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [previewEnabled, refresh])

  useEffect(() => {
    if (previewEnabled || state.status !== 'ready') return
    const bridge = readCloudAccountBridge()
    if (!bridge) return
    let cancelled = false
    let heartbeatTimer: Nullable<ReturnType<typeof heartbeatTimers.after>> = null

    const scheduleNextCheck = (): void => {
      if (cancelled) return
      heartbeatTimer = heartbeatTimers.after(DesktopSessionHeartbeatMs, () => void checkSession(), {
        label: 'cloud-account.session-heartbeat',
      })
    }

    const checkSession = async (): Promise<void> => {
      try {
        const snapshot = await bridge.getSnapshot()
        if (!cancelled) setState({ status: 'ready', snapshot, isPreview: false })
      } catch (error) {
        if (cancelled) return
        if (error instanceof AppError && error.code === 'DEVICE_REVOKED') {
          setState({ status: 'signed-out', reason: 'device-revoked' })
          return
        }
        if (error instanceof AppError && error.code === 'SESSION_REPLACED') {
          setState({ status: 'signed-out', reason: 'session-replaced' })
          return
        }
        if (error instanceof AppError && error.code === 'AUTH') {
          setState({ status: 'signed-out' })
          return
        }
        Log.tag('cloud-account').warn('Cloud account heartbeat failed', error)
        setState({ status: 'local-only' })
        return
      }
      scheduleNextCheck()
    }

    scheduleNextCheck()
    return () => {
      cancelled = true
      heartbeatTimer?.cancel()
    }
  }, [heartbeatTimers, previewEnabled, state.status])

  useEffect((): void => {
    if (
      state.status !== 'ready' ||
      state.snapshot.account.membershipLevel === 'ultra' ||
      !!state.snapshot.account.administrator
    )
      return
    if (
      !advancedRuntimeConfig.workspaceSandboxEnabled &&
      advancedRuntimeConfig.runProfileOverride === 'auto'
    )
      return
    void setAdvancedRuntimeConfig({
      workspaceSandboxEnabled: false,
      runProfileOverride: 'auto',
    })
  }, [
    advancedRuntimeConfig.runProfileOverride,
    advancedRuntimeConfig.workspaceSandboxEnabled,
    setAdvancedRuntimeConfig,
    state,
  ])

  const value: CloudAccountContextValue = {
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
  }

  return (
    <CloudAccountContext.Provider value={value}>
      {children}
      <CloudSignInDialog
        open={signInDialogOpen}
        signIn={signIn}
        signInWithGoogle={signInWithGoogle}
        openWebsitePage={openWebsitePage}
        onOpenChange={(open) => {
          setSignInDialogOpen(open)
          if (!open && state.status !== 'ready') settleSignInRequest(false)
        }}
        onSignedIn={() => settleSignInRequest(true)}
      />
    </CloudAccountContext.Provider>
  )
}

export function useCloudAccount(): CloudAccountContextValue {
  const value = useContext(CloudAccountContext)
  if (!value) {
    throw new AppError('INVARIANT', 'useCloudAccount 必须在 CloudAccountProvider 内使用。')
  }
  return value
}

export function useCloudFeatureAccess(): CloudFeatureAccess {
  const { state } = useCloudAccount()
  return useMemo(
    () =>
      state.status === 'ready'
        ? {
            workbenchEditor: true,
            pluginMarketplace: true,
            experimentalFeatures:
              state.snapshot.account.membershipLevel === 'ultra' ||
              !!state.snapshot.account.administrator,
            managedModel: isVelarModelServiceAuthorized(state.snapshot),
            managedProviderIds: getAuthorizedCloudManagedModels(state.snapshot).map(
              (config) => config.providerId
            ),
            resolved: true,
          }
        : {
            ...StandardCloudFeatureAccess,
            managedModel: false,
            managedProviderIds: [],
            resolved: state.status !== 'loading',
          },
    [state]
  )
}

export function useCloudManagedModelConfigs(): readonly ManagedModelConfig[] {
  const { state } = useCloudAccount()
  return useMemo(
    () => (state.status === 'ready' ? getAuthorizedCloudManagedModels(state.snapshot) : []),
    [state]
  )
}

const EmptyManagedModelLabels: ReadonlyMap<string, string> = new Map()

/** 托管模型 id → 展示名，供用量统计一类「只拿得到 id」的界面回译模型名。 */
export function useCloudManagedModelLabels(): ReadonlyMap<string, string> {
  const { state } = useCloudAccount()
  return useMemo(
    () =>
      state.status === 'ready'
        ? buildManagedModelLabelIndex(state.snapshot)
        : EmptyManagedModelLabels,
    [state]
  )
}
