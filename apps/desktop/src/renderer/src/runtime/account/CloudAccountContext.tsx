import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { useLocation } from 'react-router-dom'

import type { CloudAccountPageTarget } from '@velaros/ipc'
import {
  type CloudModelBillingQuery,
  type CloudModelBillingSummary,
  type CloudSupportChatRequest,
  type CloudSupportChatResponse,
  type CloudWebsitePageTarget,
} from '@velaros/ipc'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useTimerScope } from '@hooks/generic'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

import {
  type AccountBenefitsSnapshot,
  type CloudAccountBridge,
  CloudAccountPreviewBenefits,
  CloudAccountPreviewQueryKey,
  CloudAccountPreviewSnapshot,
  type CloudAccountState,
  type CloudFeatureAccessSnapshot,
  type FeedbackSubmission,
  type ManagedModelConfig,
  type ManagedModelTier,
  type RedeemCodeResult,
  StandardCloudFeatureAccess,
} from './cloudAccountModel'
import { isCloudAccountAuthenticated } from './cloudAuthenticationGate.pure'

export interface CloudFeatureAccess extends CloudFeatureAccessSnapshot {
  readonly resolved: boolean
  readonly managedModel: boolean
}

interface CloudAccountContextValue {
  readonly state: CloudAccountState
  readonly refresh: () => Promise<void>
  readonly signIn: (email: string, password: string) => Promise<void>
  readonly signInWithGoogle: () => Promise<void>
  readonly signOut: () => Promise<void>
  readonly submitFeedback: (input: FeedbackSubmission) => Promise<{ readonly id: string }>
  readonly askSupport: (input: CloudSupportChatRequest) => Promise<CloudSupportChatResponse>
  readonly getBenefits: () => Promise<AccountBenefitsSnapshot>
  readonly getModelBilling: (query?: CloudModelBillingQuery) => Promise<CloudModelBillingSummary>
  readonly updateManagedModelTier: (tier: ManagedModelTier) => Promise<void>
  readonly redeemCode: (code: string) => Promise<RedeemCodeResult>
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
    getBenefits: () => unwrap(rendererIpc.app.account.getCloudAccountBenefits()),
    getModelBilling: (query) => unwrap(rendererIpc.app.account.getCloudModelBilling(query)),
    updateManagedModelTier: (tier) =>
      unwrap(rendererIpc.app.account.updateCloudManagedModelTier(tier)),
    getModelPricing: () => unwrap(rendererIpc.app.account.getCloudModelPricing()),
    redeemCode: (code) => unwrap(rendererIpc.app.account.redeemCloudAccountCode(code)),
    signOut: () => unwrap(rendererIpc.app.account.signOutCloudAccount()),
    submitFeedback: (input) =>
      unwrap(
        rendererIpc.app.account.submitCloudAccountFeedback({
          ...input,
          images: input.images.map((image) => ({ ...image, bytes: image.bytes.slice() })),
        })
      ),
    askSupport: (input) => unwrap(rendererIpc.app.account.askCloudAccountSupport(input)),
    openWebsitePage: (target) => unwrap(rendererIpc.app.account.openCloudWebsitePage(target)),
    openAccountPage: (target) => unwrap(rendererIpc.app.account.openCloudAccountPage(target)),
    onSessionInvalidated: (listener) =>
      rendererIpc.app.account.onCloudAccountSessionInvalidated(listener),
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
        error instanceof AppError && error.code === 'DEVICE_REVOKED'
          ? { status: 'signed-out', reason: 'device-revoked' }
          : error instanceof AppError && error.code === 'SESSION_REPLACED'
            ? { status: 'signed-out', reason: 'session-replaced' }
            : error instanceof AppError && error.code === 'AUTH'
              ? { status: 'signed-out' }
              : { status: 'local-only' }
      )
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

  const askSupport = useCallback(
    async (input: CloudSupportChatRequest): Promise<CloudSupportChatResponse> => {
      if (previewEnabled)
        return {
          answer: '这是 AI 客服预览回答。正式环境会依据服务端产品知识库回答。',
          outcome: 'answered',
          sources: [{ id: 'preview', title: 'VelarOS 产品售后知识' }],
          quota: { used: 1, limit: 100, remaining: 99, resetsAt: '2026-08-01T00:00:00.000Z' },
        }
      const bridge = readCloudAccountBridge()
      if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS，再使用 AI 客服。')
      return invokeAuthenticated(() => bridge.askSupport(input))
    },
    [invokeAuthenticated, previewEnabled]
  )

  const getBenefits = useCallback(async (): Promise<AccountBenefitsSnapshot> => {
    if (previewEnabled) return CloudAccountPreviewBenefits
    const bridge = readCloudAccountBridge()
    if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS。')
    return invokeAuthenticated(() => bridge.getBenefits())
  }, [invokeAuthenticated, previewEnabled])

  const redeemCode = useCallback(
    async (code: string): Promise<RedeemCodeResult> => {
      if (previewEnabled) return { redeemed: true, softwareDays: 30, modelCreditMicros: 0 }
      const bridge = readCloudAccountBridge()
      if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS。')
      return invokeAuthenticated(() => bridge.redeemCode(code))
    },
    [invokeAuthenticated, previewEnabled]
  )

  const getModelBilling = useCallback(
    async (query?: CloudModelBillingQuery): Promise<CloudModelBillingSummary> => {
      if (previewEnabled)
        return {
          balanceCredits: 8_000,
          totalPurchasedCredits: 8_000,
          totalPaidMinorUnits: 2_000,
          totalPaidByCurrency: [{ currency: 'USD', minorUnits: 2_000 }],
          totalCreditsUsed: 0,
          topUpOffers: [],
          topUps: [],
          usage: [],
        }
      const bridge = readCloudAccountBridge()
      if (!bridge) throw new AppError('NETWORK', '请先登录 VelarOS。')
      return invokeAuthenticated(() => bridge.getModelBilling(query))
    },
    [invokeAuthenticated, previewEnabled]
  )

  const updateManagedModelTier = useCallback(
    async (tier: ManagedModelTier): Promise<void> => {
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
                      selectedTier: tier,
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
      const managedModel = await invokeAuthenticated(() => bridge.updateManagedModelTier(tier))
      setState((current) =>
        current.status === 'ready'
          ? {
              ...current,
              snapshot: { ...current.snapshot, managedModel },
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
        if (target === 'manageDevices') {
          throw new AppError('NETWORK', 'VelarOS 账户服务不可用。')
        }
        return
      }
      try {
        if (target === 'manageDevices') {
          await bridge.openAccountPage(target)
        } else {
          await invokeAuthenticated(() => bridge.openAccountPage(target))
        }
      } catch (error) {
        Log.tag('cloud-account').warn('Failed to open a VelarOS account page', error)
        if (target === 'manageDevices') throw error
      }
    },
    [invokeAuthenticated, previewEnabled]
  )

  useEffect((): void => {
    void refresh()
  }, [refresh])

  // 独立宠物窗不能越过账号门禁：启动/退出登录时先收起，账号就绪后再按用户原有开关恢复。
  useEffect((): void => {
    void rendererIpc.app.petSetAuthenticationReady(isCloudAccountAuthenticated(state.status))
  }, [state.status])

  useEffect(() => {
    if (previewEnabled) return
    const bridge = readCloudAccountBridge()
    if (!bridge) return
    return bridge.onSessionInvalidated((event) => {
      setState({ status: 'signed-out', reason: event.reason })
    })
  }, [previewEnabled])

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
      !!state.snapshot.account.official ||
      !!state.snapshot.account.administrator
    )
      return
    if (
      !advancedRuntime.config.workspaceSandboxEnabled &&
      advancedRuntime.config.runProfileOverride === 'auto'
    )
      return
    void advancedRuntime.setConfig({
      workspaceSandboxEnabled: false,
      runProfileOverride: 'auto',
    })
  }, [
    advancedRuntime.config.runProfileOverride,
    advancedRuntime.config.workspaceSandboxEnabled,
    advancedRuntime.setConfig,
    state,
  ])

  const value: CloudAccountContextValue = {
    state,
    refresh,
    signIn,
    signInWithGoogle,
    signOut,
    submitFeedback,
    askSupport,
    getBenefits,
    getModelBilling,
    updateManagedModelTier,
    redeemCode,
    openWebsitePage,
    openAccountPage,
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

export function useCloudFeatureAccess(): CloudFeatureAccess {
  const { state } = useCloudAccount()
  return useMemo(
    () =>
      state.status === 'ready'
        ? {
            workbenchEditor: true,
            pluginMarketplace: true,
            experimentalFeatures:
              !!state.snapshot.account.official || !!state.snapshot.account.administrator,
            managedModel: !!state.snapshot.managedModel?.enabled,
            resolved: true,
          }
        : {
            ...StandardCloudFeatureAccess,
            managedModel: false,
            resolved: state.status !== 'loading',
          },
    [state]
  )
}

export function useCloudManagedModelConfig(): ManagedModelConfig | undefined {
  const { state } = useCloudAccount()
  return state.status === 'ready' ? state.snapshot.managedModel : undefined
}
