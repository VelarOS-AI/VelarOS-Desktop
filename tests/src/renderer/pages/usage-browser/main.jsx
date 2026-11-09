// 用途：三个真实用量消费者共用账本/store、价格目录 Provider 与真实翻译，外部账户/更新端口受控。
import { useMemo } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import '@velaros-ai/ui/styles/components/index.css'

import { ChatLaunchUsageSummary } from '@/features/chat/components/ChatLaunchUsageSummary'
import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  createUsageLedger,
  updateUsageLedger,
  usageLedgerPage,
} from '@/hooks/chat/state/session/chatUsageLedger'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import ProfilePage from '@/pages/ProfilePage'
import TokenUsagePage from '@/pages/TokenUsagePage'
import {
  CloudAccountPreviewRewards,
  CloudAccountPreviewSnapshot,
} from '@/runtime/account/cloudAccountModel'
import { ModelPricingProvider } from '@/runtime/ModelPricingContext'

const catalogRequests = []
const notices = []
const unexpectedCalls = []
const unhandled = []
let root
let locale = 'en-US'

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function unexpected(method) {
  unexpectedCalls.push(method)
  throw new Error(`Unexpected usage fixture call: ${method}`)
}

function usage(fields) {
  return {
    kind: 'usage-telemetry',
    requestId: 'known',
    timestamp: Date.now() - 1000,
    turn: 1,
    provider: 'openai',
    model: 'gpt-5.5',
    inputTokens: 1_000_000,
    outputTokens: 0,
    totalTokens: 1_000_000,
    reasoningTokens: null,
    source: 'provider',
    confidence: 'high',
    ...fields,
  }
}

function setScenario(name) {
  const missing = usage({
    requestId: 'late',
    coverage: 'unknown',
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  })
  const records = new Map([
    ['empty', []],
    ['unpriced', [usage({ model: 'no-price-model' })]],
    ['missing', [missing]],
    ['partial', [usage({}), missing]],
    ['known-zero', [usage({ costUsd: 0 })]],
    ['missing-zero', [{ ...missing, costUsd: 0 }]],
  ]).get(name)
  if (!records) throw new Error(`Unsupported usage scenario: ${name}`)
  installUsageRecords(records)
}

function installUsageRecords(records) {
  const session = createSession({ id: 'usage-session', folderId: 'usage-folder', space: 'system' })
  session.runtime.usageTelemetry = createUsageLedger(records)
  const folder = {
    ...createFolder({ id: 'usage-folder' }),
    memberSessionIds: [session.id],
    activeMemberSessionId: session.id,
  }
  flushSync(() =>
    setChatState({ sessions: [session], folders: [folder], activeFolderId: folder.id })
  )
}

function UsageScene({ locale }) {
  const localization = useMemo(
    () => ({
      locale,
      setLocale: async (next) => window.usageProof.setLocale(next),
      t: (key, params) => translateMessage(locale, key, params),
    }),
    [locale]
  )
  return (
    <I18nContext.Provider value={localization}>
      <ModelPricingProvider>
        <MemoryRouter>
          <div data-consumer="tokens">
            <TokenUsagePage />
          </div>
          <div data-consumer="profile">
            <ProfilePage />
          </div>
          <div data-consumer="launch">
            <ChatLaunchUsageSummary />
          </div>
        </MemoryRouter>
      </ModelPricingProvider>
    </I18nContext.Provider>
  )
}

const account = {
  state: {
    status: 'ready',
    isPreview: true,
    snapshot: {
      ...CloudAccountPreviewSnapshot,
      account: { ...CloudAccountPreviewSnapshot.account, registeredAt: '2020-01-01T00:00:00.000Z' },
    },
  },
  refresh: () => unexpected('account.refresh'),
  getRewards: () => Promise.resolve(CloudAccountPreviewRewards),
  openAccountPage: () => unexpected('account.openAccountPage'),
  submitFeedback: () => unexpected('account.submitFeedback'),
}

window.usageProof = {
  account,
  unexpected,
  message: { error: (notice) => notices.push(notice), open: (notice) => notices.push(notice) },
  requestCatalog() {
    return new Promise((resolve) => catalogRequests.push({ resolve, settled: false }))
  },
  completeCatalog(index = 0) {
    const request = catalogRequests[index]
    if (!request || request.settled) throw new Error('Expected one pending catalog request')
    request.settled = true
    request.resolve(
      Result.ok({
        currency: 'USD',
        version: 'fixture',
        updatedAt: '2026-01-01',
        expiresAt: '2099-12-31',
        entries: [
          {
            provider: 'openai',
            model: 'gpt-5.5',
            aliases: [],
            inputUsdPerMillion: 2,
            outputUsdPerMillion: 8,
            source: 'fixture',
          },
        ],
      })
    )
  },
  mount() {
    root ??= createRoot(document.getElementById('root'))
    setScenario('empty')
    flushSync(() => {
      setChatDiskSessionHydrated(false)
      root.render(<UsageScene locale={locale} />)
    })
  },
  hydrate() {
    flushSync(() => setChatDiskSessionHydrated(true))
  },
  setScenario,
  setRecords(records) {
    installUsageRecords(records.map(usage))
  },
  setDocumentHidden(hidden) {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  },
  completeLateUsage() {
    flushSync(() =>
      setChatState((state) => ({
        ...state,
        sessions: state.sessions.map((session) => ({
          ...session,
          runtime: {
            ...session.runtime,
            usageTelemetry: updateUsageLedger(
              session.runtime.usageTelemetry,
              usage({ requestId: 'late', inputTokens: 2_000_000, totalTokens: 2_000_000 })
            ),
          },
        })),
      }))
    )
  },
  setLocale(next) {
    locale = next
    flushSync(() => root.render(<UsageScene locale={locale} />))
  },
  snapshot() {
    return {
      catalogRequests: catalogRequests.map(({ settled }) => ({ settled })),
      records: usageLedgerPage(getChatState().sessions[0].runtime.usageTelemetry),
      notices,
      unexpectedCalls,
      unhandled,
    }
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
    delete document.hidden
  },
}
