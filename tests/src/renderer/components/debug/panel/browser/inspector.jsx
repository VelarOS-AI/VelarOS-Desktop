import { useDebugRuns } from '@/hooks/debug/useDebugRuns'
// 使用合成追踪和真实侧栏，详情由测试端口按需提供。
import '@/styles/index.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DebugPanelShell } from '@/components/debug/panel/DebugPanelShell'
import { DebugModuleSections } from '@/components/debug/panel/DebugModuleSections'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const turns = Array.from({ length: 7 }, (_, index) => {
  const sequence = index + 1
  const issue = sequence === 5
  const execution = {
    executionId: 'script-' + sequence,
    kind: 'execute',
    language: 'node',
    status: sequence === 1 || issue ? 'failed' : 'succeeded',
    failure: sequence === 1 || issue ? { message: 'script-failure-detail' } : null,
    durationMs: 285,
    source: '// ' + sequence,
    sourceTruncated: false,
    calls: Array.from({ length: (sequence % 3) + 1 }, (_, i) => ({
      module: i === 2 ? 'velaros:files' : 'velaros:browser',
      operation: i === 0 ? 'open' : 'read',
      status: issue && !i ? 'failed' : 'succeeded',
      effect: 'none',
      input: '{}',
      output: '{}',
      truncated: false,
    })),
  }
  return {
    turnId: 'turn-' + sequence,
    requestedAt: new Date(Date.UTC(2026, 10, 2, 9, sequence)).toISOString(),
    runId: index < 3 ? 'alpha' : 'beta',
    turn: index < 3 ? sequence : sequence - 3,
    sequence,
    repair: 0,
    model: index < 3 ? 'anthropic/claude-sonnet' : 'openai/gpt-5.5',
    usage: {
      inputTokens: 4096 + index * 256,
      outputTokens: 256 + index * 11,
      cacheReadTokens: sequence === 4 ? 0 : sequence < 4 ? 3072 : 4608,
      cacheWriteTokens: 0,
    },
    timing: { modelMs: 1150 + index * 64, firstTextMs: 340, contextMs: 26, observationMs: 0 },
    response: issue ? 'rejected' : 'accepted',
    finish: 'stop',
    done: sequence === 7,
    executions: [execution],
    agents: [],
    completions: sequence === 7 || sequence === 3 ? [{ completed: true }] : [],
    gaps: ['missing record'],
    states: [],
    message: '',
    admission: { inputTokens: null, outputTokens: null, precision: null },
    detail: { request: null, response: '', decision: '', instructionManifest: '' },
  }
})
const timestamp = Date.UTC(2026, 10, 2, 8, 30)
const collected = {
  ipcEvents: [true, false, true].map((ok, i) => ({
    id: String(i),
    channel: ['chat.readSession', 'browser.navigate', 'chat.getDebugTrace'][i],
    ok,
    startedAt: timestamp + i * 111,
    durationMs: 12 + i * 21,
    error: ok ? undefined : 'Navigation timeout',
    argsPreview: '{"session":"local"}',
  })),
  consoleEntries: ['info', 'warn', 'error'].map((level, i) => ({
    id: String(i),
    timestamp: timestamp + i * 111,
    level,
    message: ['Session loaded', 'Retry scheduled', 'Navigation timeout'][i],
  })),
}
const requests = []
window.loadDebugDetail = async (payload) => {
  requests.push(payload)
  if (payload.recentBefore === 0) {
    const child = !!payload.branch
    return {
      ok: true,
      data: {
        sessionId: payload.branch ?? 'local',
        contextId: payload.contextId,
        contexts: [],
        branches: [],
        omitted: 0,
        turns: [
          {
            ...turns[4],
            response: 'accepted',
            error: null,
            runId: 'beta',
            requestedAt: new Date(timestamp + (child ? 30000 : 0)).toISOString(),
            model: child ? 'child/model' : 'older/model',
          },
        ],
      },
    }
  }
  if (payload.auxiliaryOnly)
    return { ok: true, data: { auxiliary: { requests: [], skippedPreflight: null } } }
  const turn = turns.find((item) => item.sequence === payload.detailSequence)
  return {
    ok: true,
    data: {
      turns: [
        {
          ...turn,
          message: 'Local detail ' + turn.sequence,
          gaps: ['hidden gap'],
          detail: {
            ...turn.detail,
            rawRequest: JSON.stringify({ system: 'request-proof' }),
            response: payload.contextId === 'alpha' ? 'old-proof' : 'raw-reply-proof',
          },
        },
      ],
    },
  }
}
function Inspector() {
  const [active, setActive] = useState('evaluation')
  const [width, setWidth] = useState(360)
  const [locale, setLocale] = useState('zh-CN')
  const [extra, setExtra] = useState(false)
  const source = useMemo(() => {
    const branches = extra
      ? [{ sessionId: 'child', kind: 'agent', title: 'Review changes', status: 'closed' }]
      : []
    const contexts = extra
      ? [
          { id: 'alpha', createdAt: timestamp },
          { id: 'beta', createdAt: timestamp + 60000, isCurrent: true },
        ]
      : []
    return {
      contexts,
      branches,
      loading: false,
      error: null,
      reload: () => {},
      page: {
        turns: extra
          ? turns.map((t) => ({
              ...t,
              model:
                locale === 'zh-CN'
                  ? 'openai-responses/deepseek-v4-1-flash-261214'
                  : 'provider/' + 'example'.repeat(16),
              usage: { ...t.usage, inputTokens: 13855184, cacheReadTokens: 13481092 },
              timing: { ...t.timing, modelMs: 537170 },
            }))
          : turns,
        sessionId: 'local',
        contextId: extra ? 'beta' : 'current',
        omitted: 0,
        contexts,
        branches,
      },
    }
  }, [extra, locale])
  const trace = useDebugRuns('local', source, true)
  window.inspector = { setWidth, setLocale, setExtra, requests }
  return (
    <I18nContext.Provider
      value={{ locale, setLocale, t: (k, v) => translateMessage(locale, k, v) }}
    >
      <DebugPanelShell
        open
        panelWidthPx={width}
        onPanelWidthChange={setWidth}
        onDownload={() => {}}
      >
        <DebugModuleSections
          activeModule={active}
          onActiveModuleChange={setActive}
          turnTrace={trace}
          collected={collected}
        />
      </DebugPanelShell>
    </I18nContext.Provider>
  )
}
createRoot(document.getElementById('root')).render(<Inspector />)
