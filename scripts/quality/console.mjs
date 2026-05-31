#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'

import { getFullRootScriptCommand, getFullRootScriptEntries } from '../package-scripts/full-root-scripts.mjs'
import { getScriptMetadata } from '../package-scripts/registry.mjs'
import { findProjectRoot, loadQualityConfig } from './common.mjs'
import { buildTestFileCatalog } from './test-catalog.mjs'

const rootDir = findProjectRoot()
const config = await loadQualityConfig(rootDir)
const port = Number(process.env.VELAROS_QUALITY_CONSOLE_PORT ?? 7331)
const host = '127.0.0.1'

/** 会花钱的命令（UI 标红 + 二次确认）。真正执行仍受 harness 的 deny-by-default 闸门保护。 */
const PAID_SCRIPTS = new Set(['eval:real'])

/** 启动后会常驻，控制台已不展示 dev 类命令，保留供后续扩展。 */
const LONG_RUNNING_HINT = new Set([])


/** quality.config.mjs 测试套件的中文名与说明。 */
const SUITE_ZH = {
  'test:arch-guard': { name: '架构护栏元测试', summary: 'arch-guard 规则、fixer 与边界锁的行为测试。' },
  'test:domain': { name: 'Domain 领域测试', summary: 'workspace、开发工作台与 knowledge 领域逻辑。' },
  'test:services': { name: 'Chat 服务测试', summary: '聊天上下文检索等 ancillary 服务测试。' },
  'test:quality': { name: '质量元测试', summary: 'quality.config 完整性、根脚本注册等元测试。' },
  'test:shared': { name: 'Shared 契约测试', summary: '桌面 shared 层跨进程契约与纯逻辑测试。' },
  'test:main': { name: 'Main 进程测试', summary: 'Electron 主进程逻辑与 IPC 相关测试。' },
  'test:renderer': { name: 'Renderer 逻辑测试', summary: '渲染层纯逻辑测试（不含真实 DOM 渲染）。' },
  'test:storage': { name: '存储测试', summary: '持久化、SQLite 与 workspace 存储相关测试。' },
  'test:tools': { name: '工具注册测试', summary: 'Agent 工具注册表与工具集合测试。' },
  'test:agent-runtime': { name: 'Agent Runtime 测试', summary: 'Agent 循环、提示词与执行运行时测试。' },
  'test:execution': { name: '执行生命周期测试', summary: '任务执行、状态机与生命周期相关测试。' },
  'test:packages': { name: 'Package 发布契约测试', summary: '各发布型 package 先 build 再对 dist 跑 node:test。' },
  'agent-eval:mock': { name: 'Agent Eval（回放）', summary: '确定性 cassette 回放，零成本，PR 阻塞。' },
  'agent-eval:real': { name: 'Agent Eval（真模型）', summary: '调用真实 LLM；deny-by-default，须人工审批，可能产生费用。' },
}

/** 控制台只展示测试相关命令（脚本 + quality 测试套件），不含 dev/启动/构建/静态门禁等。 */
const TEST_SCRIPT_IDS = new Set([
  'test:app',
  'test:packages',
  'test:eval:mock',
  'eval:dry-run',
  'eval:real',
])

const TAB_ORDER = ['all', 'app-test', 'pkg-test', 'agent']

const TAB_LABELS = {
  all: '全部',
  'app-test': '应用测试',
  'pkg-test': '发布包',
  agent: '智能体评估',
}

/** 与根脚本等价的 suite，控制台只保留 script 入口，避免重复展示。 */
const SUITE_DEDUPED_BY_SCRIPT = {
  'test:packages': 'test:packages',
  'agent-eval:mock': 'test:eval:mock',
  'agent-eval:real': 'eval:real',
}

function isTestSuite(suite) {
  if (!(suite.id.startsWith('test:') || suite.id.startsWith('agent-eval:'))) return false
  const scriptId = SUITE_DEDUPED_BY_SCRIPT[suite.id]
  return !scriptId || !TEST_SCRIPT_IDS.has(scriptId)
}

function classifyTestTab(item) {
  if (item.id === 'test:packages') return 'pkg-test'
  if (
    item.id.startsWith('eval:') ||
    item.id === 'test:eval:mock' ||
    item.id.startsWith('agent-eval:')
  ) {
    return 'agent'
  }
  return 'app-test'
}

/** 进程内 job 注册表：id -> { label, command, status, exitCode, startedAt, buffer, subscribers, child, pid }. */
const jobs = new Map()

function broadcast(job, payload) {
  const frame = `data: ${JSON.stringify(payload)}\n\n`
  for (const res of job.subscribers) {
    res.write(frame)
  }
}

function startProcess(label, displayCommand, command, args) {
  const id = randomUUID()
  const job = {
    id,
    label,
    command: displayCommand,
    status: 'running',
    exitCode: null,
    startedAt: new Date().toISOString(),
    buffer: [],
    subscribers: new Set(),
    child: null,
    pid: null,
  }
  jobs.set(id, job)

  // detached: 让子进程成为进程组组长，取消时可以连同它 spawn 的 shell 子进程一起 kill。
  const child = spawn(command, args, {
    cwd: rootDir,
    env: { ...process.env, FORCE_COLOR: '0' },
    detached: true,
  })
  job.child = child
  job.pid = child.pid

  const onChunk = (chunk) => {
    const text = chunk.toString()
    job.buffer.push(text)
    if (job.buffer.length > 5000) job.buffer.shift()
    broadcast(job, { type: 'log', text })
  }

  child.stdout?.on('data', onChunk)
  child.stderr?.on('data', onChunk)

  child.on('error', (error) => {
    const text = `\n[console] 启动失败：${String(error)}\n`
    job.buffer.push(text)
    broadcast(job, { type: 'log', text })
  })

  child.on('close', (code, signal) => {
    job.status = job.status === 'cancelling' || signal ? 'cancelled' : code === 0 ? 'passed' : 'failed'
    job.exitCode = code
    broadcast(job, { type: 'end', status: job.status, exitCode: job.exitCode })
    for (const res of job.subscribers) res.end()
    job.subscribers.clear()
  })

  return job
}

function cancelJob(job) {
  if (job.status !== 'running' || !job.pid) return false
  job.status = 'cancelling'
  const note = `\n[console] 收到终止请求，正在结束进程组 ${job.pid}…\n`
  job.buffer.push(note)
  broadcast(job, { type: 'log', text: note })

  try {
    process.kill(-job.pid, 'SIGTERM')
  } catch {
    try {
      job.child?.kill('SIGTERM')
    } catch {
      /* 进程可能已退出 */
    }
  }

  // 3 秒后仍未退出则强杀整组。
  setTimeout(() => {
    if (job.status === 'cancelling') {
      try {
        process.kill(-job.pid, 'SIGKILL')
      } catch {
        /* 已退出 */
      }
    }
  }, 3000)
  return true
}

function resolveRunSpec(body) {
  const kind = body.kind

  if (kind === 'script') {
    const name = String(body.name ?? body.id ?? '')
    const command = getFullRootScriptCommand(name)
    if (!command) return null
    return {
      label: `命令：${name}`,
      displayCommand: command,
      command: 'node',
      args: ['scripts/package-scripts/run.mjs', name],
    }
  }

  if (kind === 'changed') {
    return {
      label: 'changed-files 门禁',
      displayCommand: 'node scripts/quality/run.mjs --changed',
      command: 'node',
      args: ['scripts/quality/run.mjs', '--changed'],
    }
  }

  if (kind === 'free-all') {
    const freeSuites = config.suites.filter((s) => !s.manual && s.cost !== 'paid')
    const args = ['scripts/quality/run.mjs']
    for (const s of freeSuites) args.push('--suite', s.id)
    return {
      label: '全部免费 suite',
      displayCommand: `node ${args.join(' ')}`,
      command: 'node',
      args,
    }
  }

  if (kind === 'suite') {
    const suiteId = String(body.suite ?? body.id ?? '')
    if (!config.suites.some((s) => s.id === suiteId)) return null
    return {
      label: `suite：${suiteId}`,
      displayCommand: `node scripts/quality/run.mjs --suite ${suiteId}`,
      command: 'node',
      args: ['scripts/quality/run.mjs', '--suite', suiteId],
    }
  }

  if (kind === 'test-file') {
    const filePath = String(body.path ?? body.id ?? '')
    if (!filePath) return null
    return {
      label: `单文件：${filePath}`,
      displayCommand: `node scripts/quality/run-test-file.mjs ${filePath}`,
      command: 'node',
      args: ['scripts/quality/run-test-file.mjs', filePath],
    }
  }

  return null
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

function readBody(req) {
  return new Promise((resolveBody) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      try {
        resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {})
      } catch {
        resolveBody({})
      }
    })
  })
}

function readLatest() {
  const latestPath = resolve(rootDir, config.artifactRoot, 'latest.json')
  if (!existsSync(latestPath)) return null
  try {
    return JSON.parse(readFileSync(latestPath, 'utf-8'))
  } catch {
    return null
  }
}

function buildSuiteCatalogTabs() {
  const allItems = []

  for (const [name] of getFullRootScriptEntries()) {
    if (!TEST_SCRIPT_IDS.has(name)) continue
    const metadata = getScriptMetadata('velaros-desktop', name)
    const item = {
      kind: 'script',
      id: name,
      name,
      summary: metadata.summary ?? '该命令还没有登记中文说明。',
      paid: PAID_SCRIPTS.has(name),
      manual: false,
      longRunning: false,
    }
    item.tab = classifyTestTab(item)
    allItems.push(item)
  }

  for (const suite of config.suites) {
    if (!isTestSuite(suite)) continue
    const zh = SUITE_ZH[suite.id] ?? { name: suite.id, summary: suite.title }
    const item = {
      kind: 'suite',
      id: suite.id,
      name: zh.name,
      summary: zh.summary,
      paid: suite.cost === 'paid',
      manual: Boolean(suite.manual),
      longRunning: false,
    }
    item.tab = classifyTestTab(item)
    allItems.push(item)
  }

  return TAB_ORDER.map((tabId) => ({
    id: tabId,
    label: TAB_LABELS[tabId],
    items: tabId === 'all' ? allItems : allItems.filter((item) => item.tab === tabId),
  })).filter((tab) => tab.id === 'all' || tab.items.length > 0)
}

function buildConsoleCatalog() {
  const suiteTabs = buildSuiteCatalogTabs()
  const fileCatalog = buildTestFileCatalog(rootDir)

  return {
    suiteTabs,
    fileTabs: fileCatalog.tabs,
    counts: {
      suites: suiteTabs.reduce((sum, tab) => sum + tab.items.length, 0),
      files: fileCatalog.total,
    },
  }
}

function jobsPayload() {
  return [...jobs.values()]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 30)
    .map((job) => ({
      id: job.id,
      label: job.label,
      command: job.command,
      status: job.status,
      exitCode: job.exitCode,
      startedAt: job.startedAt,
    }))
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${host}:${port}`)

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(renderPage())
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/catalog') {
    sendJson(res, 200, buildConsoleCatalog())
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/latest') {
    sendJson(res, 200, { latest: readLatest() })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/jobs') {
    sendJson(res, 200, { jobs: jobsPayload() })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/run') {
    void readBody(req).then((body) => {
      const spec = resolveRunSpec(body)
      if (!spec) {
        sendJson(res, 400, { error: `无法解析运行请求：${JSON.stringify(body)}` })
        return
      }
      const job = startProcess(spec.label, spec.displayCommand, spec.command, spec.args)
      sendJson(res, 200, { id: job.id, label: job.label, command: job.command })
    })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/cancel') {
    void readBody(req).then((body) => {
      const job = jobs.get(String(body.id ?? ''))
      if (!job) {
        sendJson(res, 404, { error: 'job not found' })
        return
      }
      const ok = cancelJob(job)
      sendJson(res, 200, { ok, status: job.status })
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/stream') {
    const id = url.searchParams.get('id')
    const job = id ? jobs.get(id) : null
    if (!job) {
      sendJson(res, 404, { error: 'job not found' })
      return
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    res.write(`data: ${JSON.stringify({ type: 'log', text: job.buffer.join('') })}\n\n`)

    if (job.status !== 'running' && job.status !== 'cancelling') {
      res.write(`data: ${JSON.stringify({ type: 'end', status: job.status, exitCode: job.exitCode })}\n\n`)
      res.end()
      return
    }

    job.subscribers.add(res)
    req.on('close', () => job.subscribers.delete(res))
    return
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' })
  res.end('Not found')
})

function shutdown() {
  for (const job of jobs.values()) {
    if (job.status === 'running' && job.pid) {
      try {
        process.kill(-job.pid, 'SIGKILL')
      } catch {
        /* 已退出 */
      }
    }
  }
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

const maxPortAttempts = 10

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') {
    console.error(`[console] 服务启动失败：${String(error)}`)
    process.exit(1)
  }

  const current = Number(server.__lastPort ?? port)
  const next = current + 1
  if (next - port >= maxPortAttempts) {
    console.error(
      `[console] 端口 ${port}..${current} 都被占用。释放端口或设 VELAROS_QUALITY_CONSOLE_PORT 后重试，例如：\n` +
        `  lsof -ti tcp:${port} | xargs kill -9\n` +
        `  VELAROS_QUALITY_CONSOLE_PORT=8080 node scripts/quality/console.mjs`
    )
    process.exit(1)
  }

  console.info(`[console] 端口 ${current} 被占用，尝试 ${next}…`)
  server.__lastPort = next
  setTimeout(() => server.listen(next, host), 100)
})

server.once('listening', () => {
  const addr = server.address()
  const actual = typeof addr === 'object' && addr ? addr.port : port
  console.info(`\nVelarOS Quality Console → http://${host}:${actual}\n`)
  if (actual !== port) {
    console.info(`（端口 ${port} 被占用，已自动改用 ${actual}）`)
  }
  console.info('在浏览器打开上面的地址，点击测试命令即可运行。Ctrl+C 退出。\n')
})

server.__lastPort = port
server.listen(port, host)

function renderPage() {
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>VelarOS 测试控制台</title>
<style>
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; overflow: hidden; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
    background: #eef0f3; color: #1a1a1a; font-size: 13px; }
  .app { display: flex; flex-direction: column; height: 100vh; }
  .header { flex: none; height: 44px; padding: 0 16px; background: #fff; border-bottom: 1px solid #ddd;
    display: flex; align-items: center; gap: 12px; }
  .header h1 { font-size: 14px; margin: 0; font-weight: 650; }
  .header .status { margin-left: auto; font-size: 12px; color: #666; display: flex; align-items: center; gap: 6px;
    max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .split { flex: 1; display: grid; grid-template-columns: 1fr 1fr; min-height: 0; }
  .panel { min-height: 0; display: flex; flex-direction: column; overflow: hidden; background: #fff; }
  .panel.left { border-right: 1px solid #ddd; }
  .browse { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .browse-toolbar { flex: none; display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
    padding: 8px 16px 0; border-bottom: 1px solid #eee; }
  .view-toggle { display: flex; gap: 2px; background: #f3f4f6; border-radius: 6px; padding: 2px; }
  .view-toggle button { border: none; background: none; padding: 5px 10px; font-size: 12px; color: #666; }
  .view-toggle button.active { background: #fff; color: #2563eb; border-radius: 4px; font-weight: 600;
    box-shadow: 0 1px 2px rgba(0,0,0,.06); }
  #search { flex: 1; min-width: 120px; padding: 6px 10px; border: 1px solid #ddd; border-radius: 5px;
    font-size: 12px; }
  .group { margin-bottom: 4px; }
  .group-head { display: flex; align-items: center; gap: 8px; padding: 8px 0 4px; cursor: pointer;
    user-select: none; border-bottom: 1px solid #f0f0f0; }
  .group-head:hover { color: #2563eb; }
  .group-head .chev { font-size: 10px; color: #999; width: 12px; }
  .group-head .gtitle { font-size: 12px; font-weight: 650; color: #333; flex: 1; }
  .group-head .gcount { font-size: 11px; color: #999; }
  .group-body { padding-left: 4px; }
  .group.collapsed .group-body { display: none; }
  .row .runner { font-size: 10px; color: #888; margin-left: 6px; font-weight: normal; }
  .tabs { flex: none; display: flex; flex-wrap: wrap; gap: 2px; padding: 8px 16px 0; border-bottom: 1px solid #eee; }
  .tab { padding: 8px 12px; border: none; background: none; cursor: pointer; font-size: 12px; color: #666;
    border-bottom: 2px solid transparent; margin-bottom: -1px; }
  .tab:hover { color: #111; }
  .tab.active { color: #2563eb; border-bottom-color: #2563eb; font-weight: 600; }
  .list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 16px 12px; }
  .row { display: flex; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid #f0f0f0; }
  .row:last-child { border-bottom: none; }
  .row .info { flex: 1; min-width: 0; }
  .row .title { font-size: 13px; font-weight: 600; color: #111; }
  .row .desc { font-size: 12px; color: #666; margin-top: 2px; line-height: 1.4; }
  .row .tag { font-size: 10px; color: #999; margin-top: 2px; font-family: ui-monospace, Menlo, monospace; }
  .badge { font-size: 10px; padding: 1px 6px; border-radius: 4px; border: 1px solid #e0c080; color: #9a6b00;
    background: #fffbf0; white-space: nowrap; }
  button { cursor: pointer; border: 1px solid #ccc; background: #fff; color: #111; border-radius: 5px;
    padding: 4px 10px; font-size: 12px; flex: none; }
  button:hover { background: #f5f5f5; }
  button.run.paid { border-color: #e0c080; color: #9a6b00; }
  button.danger { border-color: #e0a0a0; color: #c0392b; }
  button.danger:hover { background: #fef2f2; }
  .log-head { flex: none; padding: 10px 16px; border-bottom: 1px solid #eee; display: flex; align-items: center; gap: 10px; }
  .log-head .lbl { flex: 1; min-width: 0; font-size: 12px; color: #444; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .log-head .lbl strong { color: #111; }
  #log { flex: 1; min-height: 0; overflow-y: auto; padding: 12px 16px; background: #fff; color: #111;
    font-family: ui-monospace, Menlo, monospace; font-size: 12px; line-height: 1.5; white-space: pre-wrap;
    word-break: break-word; border: none; }
  .jobs-bar { flex: none; height: 56px; padding: 8px 16px; border-top: 1px solid #eee; display: flex;
    gap: 6px; align-items: center; overflow-x: auto; background: #fafafa; }
  .jobs-bar .empty { font-size: 11px; color: #999; }
  .chip { flex: none; display: flex; align-items: center; gap: 5px; padding: 4px 8px; border: 1px solid #ddd;
    border-radius: 5px; font-size: 11px; cursor: pointer; background: #fff; max-width: 180px; }
  .chip.active { border-color: #2563eb; background: #eef4ff; }
  .chip .cn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 6px; height: 6px; border-radius: 50%; flex: none; }
  .dot.running, .dot.cancelling { background: #f59e0b; }
  .dot.passed { background: #16a34a; }
  .dot.failed { background: #dc2626; }
  .dot.cancelled { background: #999; }
  .empty-list { padding: 24px 0; text-align: center; color: #999; font-size: 12px; }
</style>
</head>
<body>
<div class="app">
  <header class="header">
    <h1>VelarOS 测试控制台</h1>
    <span class="status" id="latest">加载中…</span>
  </header>
  <div class="split">
    <div class="panel left">
      <div class="browse">
        <div class="browse-toolbar">
          <div class="view-toggle" id="viewToggle">
            <button type="button" data-view="suites" class="active">套件</button>
            <button type="button" data-view="files">单文件</button>
          </div>
          <input type="search" id="search" placeholder="搜索名称、说明或路径…" style="display:none" />
        </div>
        <div class="tabs" id="tabs"></div>
        <div class="list" id="list"></div>
      </div>
    </div>
    <div class="panel right">
      <div class="log-head">
        <span class="lbl" id="jobLabel">选择命令运行，输出将显示在下方</span>
        <button class="danger" id="cancelBtn" style="display:none" onclick="cancelActive()">终止</button>
      </div>
      <pre id="log"></pre>
      <div class="jobs-bar" id="jobs"><span class="empty">暂无任务</span></div>
    </div>
  </div>
</div>
<script>
  const logEl = document.getElementById('log')
  const jobLabelEl = document.getElementById('jobLabel')
  const cancelBtn = document.getElementById('cancelBtn')
  let catalog = { suiteTabs: [], fileTabs: [], counts: { suites: 0, files: 0 } }
  let viewMode = 'suites'
  let activeTab = 'app-test'
  let searchQuery = ''
  let collapsedGroups = new Set()
  let es = null
  let activeJobId = null

  function esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML }

  function matchesSearch(item, q) {
    if (!q) return true
    const hay = (item.name + ' ' + item.summary + ' ' + (item.path || item.id || '')).toLowerCase()
    return hay.includes(q)
  }

  function renderSuiteRow(item) {
    const row = document.createElement('div')
    row.className = 'row'
    const badges = item.paid ? '<span class="badge">付费</span>' : ''
    const tag = item.kind === 'suite' ? 'suite · ' + item.id : item.kind === 'script' ? 'script · ' + item.id : 'preset'
    row.innerHTML =
      '<div class="info"><div class="title">' + esc(item.name) + '</div>' +
      '<div class="desc">' + esc(item.summary) + '</div>' +
      '<div class="tag">' + esc(tag) + '</div></div>' +
      badges +
      '<button class="run' + (item.paid ? ' paid' : '') + '">运行</button>'
    row.querySelector('button').onclick = () => runItem(item)
    return row
  }

  function renderFileRow(item) {
    const row = document.createElement('div')
    row.className = 'row'
    const runner = item.runner === 'node' ? 'node:test' : 'bun'
    row.innerHTML =
      '<div class="info"><div class="title">' + esc(item.name) +
      '<span class="runner">' + esc(runner) + '</span></div>' +
      '<div class="desc">' + esc(item.summary) + '</div>' +
      '<div class="tag">' + esc(item.path) + '</div></div>' +
      '<button class="run">运行</button>'
    row.querySelector('button').onclick = () => runItem(item)
    return row
  }

  function renderSuiteList() {
    const tab = catalog.suiteTabs.find((t) => t.id === activeTab) || catalog.suiteTabs[0]
    const host = document.getElementById('list')
    host.innerHTML = ''
    if (!tab || !tab.items.length) {
      host.innerHTML = '<div class="empty-list">该分类下暂无命令</div>'
      return
    }
    for (const item of tab.items) host.appendChild(renderSuiteRow(item))
  }

  function renderFileList() {
    const tab = catalog.fileTabs.find((t) => t.id === activeTab) || catalog.fileTabs[0]
    const host = document.getElementById('list')
    host.innerHTML = ''
    const q = searchQuery.trim().toLowerCase()
    if (!tab || !tab.groups.length) {
      host.innerHTML = '<div class="empty-list">该分类下暂无测试文件</div>'
      return
    }

    let shown = 0
    for (const group of tab.groups) {
      const items = group.items.filter((item) => matchesSearch(item, q))
      if (!items.length) continue
      shown += items.length

      const wrap = document.createElement('div')
      wrap.className = 'group' + (collapsedGroups.has(group.id) ? ' collapsed' : '')
      const head = document.createElement('div')
      head.className = 'group-head'
      head.innerHTML =
        '<span class="chev">' + (collapsedGroups.has(group.id) ? '▸' : '▾') + '</span>' +
        '<span class="gtitle">' + esc(group.label) + '</span>' +
        '<span class="gcount">' + items.length + '</span>'
      head.onclick = () => {
        if (collapsedGroups.has(group.id)) collapsedGroups.delete(group.id)
        else collapsedGroups.add(group.id)
        renderFileList()
      }
      const body = document.createElement('div')
      body.className = 'group-body'
      for (const item of items) body.appendChild(renderFileRow(item))
      wrap.appendChild(head)
      wrap.appendChild(body)
      host.appendChild(wrap)
    }

    if (!shown) {
      host.innerHTML = '<div class="empty-list">没有匹配的测试文件</div>'
    }
  }

  function renderList() {
    if (viewMode === 'files') renderFileList()
    else renderSuiteList()
  }

  function renderTabs() {
    const host = document.getElementById('tabs')
    host.innerHTML = ''
    const tabs = viewMode === 'files' ? catalog.fileTabs : catalog.suiteTabs
    for (const tab of tabs) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'tab' + (tab.id === activeTab ? ' active' : '')
      const count = viewMode === 'files' ? (tab.fileCount ?? 0) : tab.items.length
      btn.textContent = tab.label + ' (' + count + ')'
      btn.onclick = () => { activeTab = tab.id; renderTabs(); renderList() }
      host.appendChild(btn)
    }
  }

  function syncViewToggle() {
    document.querySelectorAll('#viewToggle button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewMode)
    })
    const searchEl = document.getElementById('search')
    searchEl.style.display = viewMode === 'files' ? 'block' : 'none'
  }

  async function loadCatalog() {
    catalog = await fetch('/api/catalog').then((r) => r.json())
    if (!catalog.suiteTabs) {
      catalog = { suiteTabs: catalog.tabs || [], fileTabs: [], counts: { suites: 0, files: 0 } }
    }
    renderTabs()
    renderList()
    syncViewToggle()
  }

  async function loadLatest() {
    const { latest } = await fetch('/api/latest').then((r) => r.json())
    const el = document.getElementById('latest')
    if (!latest) { el.textContent = '尚无运行记录'; return }
    const ts = latest.testSummary
    el.innerHTML = '<span class="dot ' + (latest.status === 'passed' ? 'passed' : 'failed') + '"></span> ' +
      esc(latest.status) + (ts ? ' · 测试 ' + ts.tests : '')
  }

  async function loadJobs() {
    const { jobs } = await fetch('/api/jobs').then((r) => r.json())
    const host = document.getElementById('jobs')
    if (!jobs.length) { host.innerHTML = '<span class="empty">暂无任务</span>'; return }
    host.innerHTML = ''
    for (const j of jobs.slice(0, 12)) {
      const chip = document.createElement('div')
      chip.className = 'chip' + (j.id === activeJobId ? ' active' : '')
      const canCancel = j.status === 'running' || j.status === 'cancelling'
      chip.innerHTML = '<span class="dot ' + j.status + '"></span><span class="cn">' + esc(j.label) + '</span>' +
        (canCancel ? '<button class="danger" style="padding:1px 5px;font-size:10px">停</button>' : '')
      chip.onclick = (e) => {
        if (e.target.tagName === 'BUTTON') { e.stopPropagation(); cancelJob(j.id); return }
        attach(j.id, j.label, j.status)
      }
      host.appendChild(chip)
    }
  }

  function attach(id, label, status) {
    activeJobId = id
    jobLabelEl.innerHTML = '正在查看：<strong>' + esc(label) + '</strong>'
    cancelBtn.style.display = (status === 'running' || status === 'cancelling') ? 'inline-block' : 'none'
    logEl.textContent = ''
    if (es) es.close()
    es = new EventSource('/api/stream?id=' + id)
    es.onmessage = (event) => {
      const msg = JSON.parse(event.data)
      if (msg.type === 'log') {
        logEl.textContent += msg.text
        logEl.scrollTop = logEl.scrollHeight
      } else if (msg.type === 'end') {
        logEl.textContent += '\\n--- 结束 · ' + msg.status + ' · exit ' + msg.exitCode + ' ---\\n'
        logEl.scrollTop = logEl.scrollHeight
        cancelBtn.style.display = 'none'
        es.close()
        loadLatest()
        loadJobs()
      }
    }
    loadJobs()
  }

  async function runItem(item) {
    if (item.paid && !confirm('「' + item.name + '」可能产生费用。\\n仍受 deny-by-default 保护，未配审批只会跳过。确定运行？')) return
    if (item.longRunning && !confirm('「' + item.name + '」是长时间/常驻命令，需手动终止。确定运行？')) return
    const spec = { kind: item.kind, id: item.id }
    if (item.kind === 'script') spec.name = item.id
    if (item.kind === 'suite') spec.suite = item.id
    if (item.kind === 'test-file') spec.path = item.path
    const r = await fetch('/api/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spec),
    }).then((x) => x.json())
    if (r.error) { jobLabelEl.textContent = r.error; return }
    attach(r.id, r.label, 'running')
  }

  async function cancelJob(id) {
    await fetch('/api/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    loadJobs()
  }
  function cancelActive() { if (activeJobId) cancelJob(activeJobId) }

  document.getElementById('viewToggle').onclick = (e) => {
    const btn = e.target.closest('button[data-view]')
    if (!btn) return
    viewMode = btn.dataset.view
    activeTab = 'app-test'
    syncViewToggle()
    renderTabs()
    renderList()
  }
  document.getElementById('search').oninput = (e) => {
    searchQuery = e.target.value
    renderList()
  }

  loadCatalog()
  loadLatest()
  loadJobs()
  setInterval(loadLatest, 8000)
  setInterval(loadJobs, 2000)
</script>
</body>
</html>`
}
