// 隔离 Electron 组合夹具：正式会话、执行、流持久化与 IPC；模型和账号装配由夹具控制。
import assert from 'node:assert/strict'
import { access, mkdir, open, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { app, BrowserWindow, ipcMain } from 'electron'

import { ChatStreamBridge } from '../../../../src/main/adapters/ipc/ChatStreamBridge'
import { createConversationRuntime } from '../../../../src/main/application/runtime/ConversationRuntime'
import { createShellHostRegistry } from '../../../../src/main/application/services/ShellHostRegistry'
import { StreamRecoveryStore } from '../../../../src/main/application/state/StreamRecoveryStore'
import { ConversationFixturePerson, createConversationFixtureIdentity } from '../../../fixtures/conversationPerson'

const root = process.env.VELAROS_RESTART_ROOT
const mode = process.env.VELAROS_RESTART_MODE
const fault = process.env.VELAROS_RESTART_FAULT
const original = 'Create effect.txt exactly once with the text restart-proof. Verify the file before completing.'
assert(root && ['first', 'resume'].includes(mode))
const workspace = join(root, 'project')
const output = join(root, `${fault}-${mode}`)
await mkdir(output, { recursive: true })
await mkdir(workspace, { recursive: true })
await mkdir(join(root, 'electron'), { recursive: true })
app.setPath('userData', join(root, 'electron'))
app.dock?.hide()
await app.whenReady()
const window = new BrowserWindow({
  show: false,
  width: 1000,
  height: 700,
  webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: false },
})
window.webContents.on('console-message', (_event, level, message) => console.error('renderer:', level, message))
window.webContents.on('render-process-gone', (_event, details) => console.error('renderer gone:', details))
const shells = createShellHostRegistry()
const recovery = new StreamRecoveryStore({
  pathOf: (id) => join(root, 'streams', id, 'stream-recovery.jsonl'),
  sessionsRoot: () => join(root, 'streams'),
  reportError: (error) => { throw error },
  batchDelayMs: 0,
})
let bridge
let businessCalls = 0
let originalRetained = false
const frames = []
const marker = (request) => {
  const found = request.protocol.match(/当前帧标记：(@@s[0-9a-z]+)。普通/) ??
    request.protocol.match(/(@@s[0-9a-z]+) execute/)
  assert(found)
  return found[1]
}
async function persist(path, text) {
  const file = await open(path, 'w', 0o600)
  try { await file.writeFile(text); await file.sync() } finally { await file.close() }
}
async function checkpoint(name) {
  await bridge.flush()
  const ui = await window.webContents.executeJavaScript('window.restartFixture.snapshot()')
  await persist(join(root, 'renderer-state.json'), ui.serialized)
  await writeFile(join(output, 'ui.json'), JSON.stringify(ui, null, 2))
  await writeFile(join(output, 'ui.png'), (await window.webContents.capturePage()).toPNG())
  await writeFile(join(output, 'frames.json'), JSON.stringify(frames, null, 2))
  await persist(join(output, `${name  }.json`), JSON.stringify({
    pid: process.pid, rendererPid: window.webContents.getOSProcessId(), businessCalls,
    originalRetained, uiStatus: ui.status, isStreaming: ui.isStreaming,
  }, null, 2))
}
const waitForDeath = () => new Promise(() => {})
const model = {
  id: 'desktop-restart-fixture',
  limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 8192 },
  estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'fixture' }),
  async *stream(request) {
    const phase = request.materials.find((item) => item.origin.startsWith('completion-'))
    frames.push(request)
    if (phase) {
      const material = JSON.parse(phase.text)
      const value = phase.origin === 'completion-requirements' ? {
        complete: true,
        requirements: [{ id: 'file', label: 'Actual effect file', evidenceKind: 'artifact', artifacts: ['file:effect.txt'],
          anchors: [{ sourceId: material.originalInputs[0].ref.id, quote: material.originalInputs[0].text }] }],
      } : { requirementsComplete: true, checks: [{ id: 'file', status: 'passed', reason: 'Fixture checks the supplied file bytes',
        evidence: [{ identity: 'file:effect.txt', quote: material.materials[0].text }] }] }
      yield { type: 'text', text: JSON.stringify(value) }
      yield { type: 'usage', inputTokens: 11, outputTokens: 7 }
      yield { type: 'finish', reason: 'stop' }
      return
    }
    businessCalls++
    originalRetained ||= JSON.stringify(request).includes(original)
    if (mode === 'first' && fault === 'partial-response') {
      yield { type: 'text', text: `${marker(request)} execute\nimport` }
      await checkpoint('ready-to-kill')
      await waitForDeath()
      return
    }
    if (mode === 'first' && businessCalls === 2) {
      await checkpoint('ready-to-kill')
      await waitForDeath()
      return
    }
    if (businessCalls === 1) {
      let exists = true
      try { await access(join(workspace, 'effect.txt')) } catch (error) {
        if (error.code !== 'ENOENT') throw error
        exists = false
      }
      const code = exists
        ? "import {readFile} from 'node:fs/promises'; console.log(await readFile('effect.txt','utf8'));"
        : "import {writeFile,readFile} from 'node:fs/promises'; await writeFile('effect.txt','restart-proof',{flag:'wx'}); console.log(await readFile('effect.txt','utf8'));"
      yield { type: 'text', text: `${marker(request)} execute\n${code}\n${marker(request)}\n` }
    } else yield { type: 'text', text: `Verified the requested file.\n${marker(request)} done` }
    yield { type: 'usage', inputTokens: 101, outputTokens: 17 }
    yield { type: 'finish', reason: 'stop' }
  },
}
const runtime = createConversationRuntime({
  ...createConversationFixtureIdentity(),
  shells,
  nodeExecutable: process.env.VELAROS_RESTART_NODE,
  dataDir: join(root, 'context'),
  workspace: () => workspace,
  shellRoot: () => workspace,
  configure: async () => ({ model, confirmationMode: 'never-ask', toolProtocol: 'text' }),
  stream: (sessionId, onFailure) => (bridge = new ChatStreamBridge({
    publish: envelope => window.webContents.send('chat:stream-event', envelope), sourceSessionId: sessionId, recovery, onRecoveryFailure: onFailure,
  })),
})
ipcMain.handle('restart-bootstrap', async () => ({
  mode, original,
  stored: mode === 'resume' ? JSON.parse(await readFile(join(root, 'renderer-state.json'), 'utf8')) : null,
  snapshots: mode === 'resume' ? await recovery.getSnapshots([{ sessionId: 'session' }]) : [],
}))
const ready = new Promise((resolve) => ipcMain.once('restart-ready', resolve))
await window.loadFile(join(import.meta.dirname, 'restart.html'))
let readyTimer
try {
  await Promise.race([ready, new Promise((_, reject) => {
    readyTimer = setTimeout(async () => {
      const page = await window.webContents.executeJavaScript('({text:document.body.innerText,require:typeof window.require,fixture:typeof window.restartFixture})')
      reject(new Error(`Renderer bootstrap timed out: ${  JSON.stringify(page)}`))
    }, 15000)
  })])
} finally { clearTimeout(readyTimer) }
if (mode === 'resume') {
  const restored = await window.webContents.executeJavaScript('window.restartFixture.snapshot()')
  assert.equal(restored.isStreaming, false)
  assert.notEqual(restored.status, 'completed')
  assert(restored.serialized.includes(original))
  await writeFile(join(output, 'restored-ui.json'), JSON.stringify(restored, null, 2))
  await window.webContents.executeJavaScript('window.restartFixture.continue()')
}
const run = runtime.resolve('session').submit({
  personId: ConversationFixturePerson.id,
  sessionId: 'session', workspaceRoot: workspace,
  message: { role: 'user', textBlocks: [mode === 'first' ? original : 'Continue the original task, check existing effects before acting.'], toolCalls: [] },
})
try {
  await run.accepted
  await run.completed
  await checkpoint('completed')
  assert(originalRetained)
  assert.equal(await readFile(join(workspace, 'effect.txt'), 'utf8'), 'restart-proof')
  const ui = await window.webContents.executeJavaScript('window.restartFixture.snapshot()')
  assert.equal(ui.status, 'completed')
  assert.equal(ui.markerStatus, 'completed')
  await runtime.close()
  await shells.dispose()
  await recovery.close()
  app.exit(0)
} catch (error) {
  await writeFile(join(output, 'failure.txt'), error.stack ?? String(error))
  console.error(error)
  app.exit(1)
}
