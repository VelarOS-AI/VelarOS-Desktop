// 使用合成追踪和真实侧栏，详情由测试端口按需提供。
import '@/styles/index.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import { useState } from 'react'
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
    status: 'succeeded',
    failure: null,
    durationMs: 285,
    source: '// ' + sequence,
    sourceTruncated: false,
    calls: Array.from({ length: (sequence % 3) + 1 }, (_, i) => ({
      module: 'velaros:browser',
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
    response: 'accepted',
    finish: 'stop',
    done: sequence === 7,
    executions: [execution],
    agents: [],
    completions: sequence === 7 || sequence === 3 ? [{ completed: true }] : [],
    gaps: [],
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
window.loadDebugDetail = (payload) => {
  requests.push(payload)
  const turn = turns.find((item) => item.sequence === payload.detailSequence)
  return { ok: true, data: { turns: [{ ...turn, message: 'Local detail ' + turn.sequence }] } }
}
function Inspector() {
  const [active, setActive] = useState('evaluation')
  const [width, setWidth] = useState(360)
  const [locale, setLocale] = useState('zh-CN')
  const [branch, setBranch] = useState(null)
  const [contextId, setContextId] = useState(null)
  const [extra, setExtra] = useState(false)
  const branches = [{ sessionId: 'child', kind: 'agent', title: 'Review changes' }]
  const contexts = extra
    ? [
        { id: 'alpha', createdAt: timestamp },
        { id: 'beta', createdAt: timestamp + 100 },
      ]
    : []
  const trace = {
    rootSessionId: 'local',
    contexts,
    contextId,
    setContextId,
    branch,
    setBranch,
    branches,
    loading: false,
    error: null,
    reload: () => {},
    page: {
      turns: extra
        ? turns.map((t) => ({ ...t, model: 'provider/' + 'example'.repeat(16) }))
        : turns,
      sessionId: branch ?? 'local',
      contextId: contextId ?? 'current',
      omitted: 0,
      contexts,
      branches,
    },
  }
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
