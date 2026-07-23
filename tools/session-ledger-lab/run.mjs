// 用途：SessionStore 树形账本引擎的**存储级验证 harness**（WS2 阶段 A）+ **影子双写对账**（阶段 B）。
//       阶段 A（默认 / `verify`）：从 .data/ 拷贝真实会话，逐会话「转换→写账本→重读→buildContextEntries→
//       逐字节对比」+ append 幂等/branch/压缩边界/尾行恢复四属性电池，产出通过率 + 形状缺口清单。
//       阶段 B（`reconcile`）：对拷贝的真实数据回放对账「账本重建投影(经影子镜像代码路径) vs 现存快照直投」
//       + harness 级驱动影子模式代码路径（构造 ChatService 级保存调用序列 + 压缩，喂真实 ChatLedgerMirror）。
//       纯验证、零生产接线。
//
// 运行：bun tools/session-ledger-lab/run.mjs [verify] [maxSessions]   # 阶段 A（默认）
//       bun tools/session-ledger-lab/run.mjs reconcile [maxSessions]  # 阶段 B 影子双写对账
import { appendFileSync,cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ChatLedgerMirror,
  chatSaveSnapshotToProjectionSource,
} from '../../apps/desktop/src/main/chat/ledger/ChatLedgerMirror.ts'
import { projectChatSessionToLedgerDrafts } from '../../apps/desktop/src/main/chat/ledger/chatSessionLedgerProjection.ts'
import {
  chatSessionRecordToProjectionSnapshot,
  SessionLedgerReadAssembler,
} from '../../apps/desktop/src/main/chat/ledger/SessionLedgerReadAssembler.ts'
import { canonicalJsonStringify, readLedgerFile,SessionStore } from '../../packages/agent-runtime/src/kernel/session-store/index.ts'

import { convertSessionToLedgerDrafts } from './legacy-converter.mjs'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DATA_SESSIONS_DIR = join(REPO_ROOT, '.data', 'storage', 'chat', 'sessions')
const RUN_ID = new Date().toISOString().replace(/[:.]/gu, '-')
// scratch 根：仓内 gitignored 目录（对齐 tools/agent-lab/runs/ 先例），运行产物不脏工作树。
const SCRATCH_ROOT = join(REPO_ROOT, 'tools', 'session-ledger-lab', 'runs', RUN_ID)

/** 确定性引擎端口：固定步进时钟 + 序号 id 工厂，让账本字节可复现。 */
function deterministicPorts(ledgerDir) {
  let seq = 0
  return {
    locator: { resolveLedgerPath: (id) => join(ledgerDir, `${sanitize(id)}.jsonl`) },
    now: () => 1_700_000_000_000 + seq,
    nextEntryId: () => `e${(seq++).toString().padStart(6, '0')}`,
    warn: () => undefined,
  }
}

function sanitize(id) {
  return String(id).replace(/[^\w.-]/gu, '_')
}

function mkdirp(dir) {
  mkdirSync(dir, { recursive: true })
}

// ── 真实数据：拷贝 + 逐会话往返验证 ─────────────────────────────────────────────

function listRealSessionDirs() {
  if (!existsSync(DATA_SESSIONS_DIR)) return []
  return readdirSync(DATA_SESSIONS_DIR)
    .map((name) => join(DATA_SESSIONS_DIR, name))
    .filter((dir) => {
      try {
        return statSync(dir).isDirectory() && existsSync(join(dir, 'archive', 'manifest.json'))
      } catch {
        return false
      }
    })
}

async function verifyRealSession(sessionDir, sourceRoot, ledgerDir) {
  const id = sessionDir.split('/').filter(Boolean).pop()
  // 拷贝 archive/ 到 scratch（只读转换的隔离副本），从副本转换。
  const copyDir = join(sourceRoot, sanitize(id))
  cpSync(join(sessionDir, 'archive'), join(copyDir, 'archive'), { recursive: true })

  const converted = convertSessionToLedgerDrafts(copyDir)
  const result = {
    sessionId: converted.sessionId,
    messageCount: converted.messageCount,
    draftCount: converted.drafts.length,
    gaps: converted.gaps,
    pass: false,
    failure: null,
    warnings: [],
  }

  const store = new SessionStore(deterministicPorts(ledgerDir))
  let draftIndex = 0
  try {
    const ledger = await store.create(converted.sessionId)
    for (const draft of converted.drafts) {
      await ledger.append(draft)
      draftIndex += 1
    }
    const memEntries = canonicalJsonStringify(ledger.getEntries())
    const memContext = canonicalJsonStringify(ledger.buildContextEntries())
    await ledger.close()

    const reopened = await store.open(converted.sessionId)
    const diskEntries = canonicalJsonStringify(reopened.getEntries())
    const diskContext = canonicalJsonStringify(reopened.buildContextEntries())
    result.warnings = [...reopened.warnings]
    await reopened.close()

    const fidelityOk = memEntries === diskEntries
    const contextOk = memContext === diskContext
    result.pass = fidelityOk && contextOk
    if (!result.pass) {
      result.failure = `roundtrip mismatch: fidelity=${fidelityOk} context=${contextOk}`
    }
  } catch (error) {
    result.failure = `append/reopen threw at draft #${draftIndex} — ${error?.message ?? String(error)}`
  }
  return result
}

// ── 属性电池（合成账本，确定性端口）─────────────────────────────────────────────

async function propAppendIdempotentReplay(baseDir) {
  const seq = [
    { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'a' }] } },
    { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'b' }] } },
    { type: 'message', message: { role: 'user', content: 'c' } },
  ]
  const build = async (dir) => {
    const store = new SessionStore(deterministicPorts(dir))
    const led = await store.create('replay')
    for (const d of seq) await led.append(d)
    const bytes = canonicalJsonStringify(led.getEntries())
    await led.close()
    return { store, bytes }
  }
  const first = await build(join(baseDir, 'r1'))
  const second = await build(join(baseDir, 'r2'))
  const bytesIdentical = first.bytes === second.bytes
  // 重读幂等：同一文件读三次结果一致。
  const reads = []
  for (let i = 0; i < 3; i += 1) {
    const r = await readLedgerFile(join(baseDir, 'r1', 'replay.jsonl'))
    reads.push(canonicalJsonStringify(r.entries))
  }
  const rereadIdempotent = reads.every((r) => r === reads[0])
  return {
    name: 'append-idempotent-replay',
    pass: bytesIdentical && rereadIdempotent,
    detail: `deterministic-bytes=${bytesIdentical} reread-idempotent=${rereadIdempotent}`,
  }
}

async function propBranchIntegrity(baseDir) {
  const store = new SessionStore(deterministicPorts(join(baseDir, 'branch')))
  const led = await store.create('branch')
  const a = await led.append({ type: 'message', message: { role: 'user', content: 'A' } })
  const b = await led.append({ type: 'message', message: { role: 'assistant', content: 'B' } })
  const c = await led.append({ type: 'message', message: { role: 'user', content: 'C' } })
  led.branch(a.id)
  const d = await led.append({ type: 'message', message: { role: 'assistant', content: 'D' } })
  const e = await led.append({ type: 'message', message: { role: 'user', content: 'E' } })
  const leaves = new Set(led.getTree().leafIds)
  const eLineage = led.buildContextEntries().map((x) => x.id)
  led.branch(c.id)
  const cLineage = led.buildContextEntries().map((x) => x.id)
  led.branch(e.id)
  const forked = await led.fork('branch-fork')
  const forkLineage = forked.getEntries().map((x) => x.id)
  await forked.close()
  await led.close()

  const pass =
    leaves.has(c.id) &&
    leaves.has(e.id) &&
    leaves.size === 2 &&
    eLineage.join() === [a.id, d.id, e.id].join() &&
    cLineage.join() === [a.id, b.id, c.id].join() &&
    forkLineage.join() === [a.id, d.id, e.id].join()
  return {
    name: 'branch-integrity',
    pass,
    detail: `leaves=${[...leaves]} E=[${eLineage}] C=[${cLineage}] fork=[${forkLineage}]`,
  }
}

async function propCompactionBoundary(baseDir) {
  const store = new SessionStore(deterministicPorts(join(baseDir, 'compaction')))
  const led = await store.create('compaction')
  const a = await led.append({ type: 'message', message: { role: 'user', content: 'A' } })
  const b = await led.append({ type: 'message', message: { role: 'assistant', content: 'B' } })
  const c = await led.append({ type: 'message', message: { role: 'user', content: 'C' } })
  const comp = await led.append({ type: 'compaction', summary: 'SUMMARY-OF-AB', replacedEntryIds: [a.id, b.id] })
  const ctx = led.buildContextEntries()
  await led.close()

  const ids = ctx.map((x) => x.id)
  const aAbsent = !ids.includes(a.id)
  const bAbsent = !ids.includes(b.id)
  const summaryEntry = ctx.find((x) => x.id === comp.id)
  const summaryPresent = summaryEntry?.type === 'compaction' && summaryEntry.summary === 'SUMMARY-OF-AB'
  const cPresent = ids.includes(c.id)
  const summaryBeforeC = ids.indexOf(comp.id) < ids.indexOf(c.id)
  return {
    name: 'compaction-boundary-replacement',
    pass: aAbsent && bAbsent && summaryPresent && cPresent && summaryBeforeC,
    detail: `context=[${ids}] A/B absent=${aAbsent && bAbsent} summary=${summaryPresent} C=${cPresent} order=${summaryBeforeC}`,
  }
}

async function propTailCorruptionRecovery(baseDir) {
  const dir = join(baseDir, 'tail')
  const store = new SessionStore(deterministicPorts(dir))
  const led = await store.create('tail')
  for (let i = 0; i < 4; i += 1) {
    await led.append({ type: 'message', message: { role: 'user', content: `m${i}` } })
  }
  await led.close()
  const path = join(dir, 'tail.jsonl')
  // 模拟崩溃在 write 中途：追加一段没有换行的半截 JSON。
  appendFileSync(path, '{"type":"message","id":"torn","parentId":null,"createdAt":1,"messa')

  const reopened = await store.open('tail')
  const recoveredCount = reopened.getEntries().length
  const warned = reopened.warnings.length > 0
  // 修复后能继续 append 且重读干净。
  await reopened.append({ type: 'message', message: { role: 'assistant', content: 'after-repair' } })
  await reopened.close()
  const finalRead = await readLedgerFile(path)
  const contextOk = reopened.buildContextEntries !== undefined

  const pass = recoveredCount === 4 && warned && finalRead.entries.length === 5 && !finalRead.truncatedTail && contextOk
  return {
    name: 'tail-corruption-recovery',
    pass,
    detail: `recovered=${recoveredCount}/4 warned=${warned} after-append=${finalRead.entries.length}/5 clean=${!finalRead.truncatedTail}`,
  }
}

// ── 报告 ────────────────────────────────────────────────────────────────────────

function aggregateGaps(sessionResults) {
  const agg = new Map()
  for (const r of sessionResults) {
    for (const gap of r.gaps) {
      const existing = agg.get(gap.kind)
      if (existing) {
        existing.sessions += 1
        existing.occurrences += gap.count
      } else {
        agg.set(gap.kind, { kind: gap.kind, detail: gap.detail, sessions: 1, occurrences: gap.count })
      }
    }
  }
  return [...agg.values()].sort((a, b) => b.occurrences - a.occurrences)
}

async function runVerify(maxSessions) {
  mkdirp(SCRATCH_ROOT)
  const sourceRoot = join(SCRATCH_ROOT, 'source')
  const ledgerDir = join(SCRATCH_ROOT, 'ledgers')
  const propDir = join(SCRATCH_ROOT, 'properties')
  mkdirp(sourceRoot)
  mkdirp(ledgerDir)
  mkdirp(propDir)

  const realDirs = listRealSessionDirs().slice(0, maxSessions)
  const sessionResults = []
  for (const dir of realDirs) {
    sessionResults.push(await verifyRealSession(dir, sourceRoot, ledgerDir))
  }

  const properties = [
    await propAppendIdempotentReplay(propDir),
    await propBranchIntegrity(propDir),
    await propCompactionBoundary(propDir),
    await propTailCorruptionRecovery(propDir),
  ]

  const passed = sessionResults.filter((r) => r.pass)
  const failed = sessionResults.filter((r) => !r.pass)
  const gapAgg = aggregateGaps(sessionResults)
  const propsPass = properties.every((p) => p.pass)
  const overall = failed.length === 0 && propsPass

  const report = {
    runId: RUN_ID,
    dataRoot: DATA_SESSIONS_DIR,
    sessions: { total: sessionResults.length, passed: passed.length, failed: failed.length },
    properties,
    shapeGaps: gapAgg,
    failures: failed.map((r) => ({ sessionId: r.sessionId, failure: r.failure })),
    perSession: sessionResults.map((r) => ({
      sessionId: r.sessionId,
      messageCount: r.messageCount,
      draftCount: r.draftCount,
      pass: r.pass,
      warnings: r.warnings,
    })),
    overall: overall ? 'PASS' : 'FAIL',
  }
  writeFileSync(join(SCRATCH_ROOT, 'report.json'), JSON.stringify(report, null, 2))

  // 控制台摘要
  const line = (s) => process.stdout.write(`${s}\n`)
  line('')
  line('══ SessionStore 存储级验证 harness ══')
  line(`run: ${RUN_ID}`)
  line(`data root: ${DATA_SESSIONS_DIR}`)
  line(`scratch: ${SCRATCH_ROOT}`)
  line('')
  line(`真实会话: ${sessionResults.length} 个 → 通过 ${passed.length} / 失败 ${failed.length}`)
  if (failed.length > 0) {
    line('失败明细:')
    for (const r of failed) line(`  ✗ ${r.sessionId}: ${r.failure}`)
  }
  line('')
  line('属性电池:')
  for (const p of properties) line(`  ${p.pass ? '✓' : '✗'} ${p.name} — ${p.detail}`)
  line('')
  line('形状缺口清单（切写阶段的形状缺口账）:')
  for (const g of gapAgg) {
    line(`  · ${g.kind}  [${g.sessions} 会话 / ${g.occurrences} 次]`)
    line(`      ${g.detail}`)
  }
  line('')
  line(`报告: ${join(SCRATCH_ROOT, 'report.json')}`)
  line(`总判定: ${report.overall}`)
  line('')

  return overall
}

// ── 阶段 B：影子双写对账 ─────────────────────────────────────────────────────────
//
// 对账不改现有转换器/引擎一行；复用同一投影权威（legacy-converter → projectChatSessionToLedgerDrafts）
// 与逐字节对比逻辑（canonicalJsonStringify）。两条支路：
//   1) 真实数据回放对账：从磁盘存档重建 ChatSessionStateSaveSnapshot，喂**真实 ChatLedgerMirror** 的
//      影子代码路径 → 账本重建投影；与「现存快照直投」（同一投影权威直接喂裸 SessionStore）逐字节对比。
//   2) 影子模式代码路径 harness 驱动：构造 ChatService 级增量保存调用序列 + 压缩产物，喂镜像，断言去重、
//      CompactionEntry 落盘、buildContextEntries 折叠——非 UI E2E。

/** 影子镜像用的确定性端口（固定步进时钟 + 序号 id），让账本字节可复现、可与直投逐字节对比。 */
function deterministicMirrorDeps(ledgerDir) {
  let seq = 0
  return {
    locator: { resolveLedgerPath: (id) => join(ledgerDir, `${sanitize(id)}.jsonl`) },
    now: () => 1_700_000_000_000 + seq,
    nextEntryId: () => `e${(seq++).toString().padStart(6, '0')}`,
  }
}

/** 从磁盘存档重建 renderer 保存快照（ChatSessionStateSaveSnapshot 形状）：只取 active spine。 */
function reconstructSnapshotFromArchive(archiveDir, manifest) {
  const activeTimelineKey =
    typeof manifest.activeTimelineKey === 'string' && manifest.activeTimelineKey
      ? manifest.activeTimelineKey
      : 'branch:active'
  // 让镜像 normalizer 计算出的 key（branch:${session.activeBranchId}）与本 timeline key 对齐。
  const activeBranchId = activeTimelineKey.startsWith('branch:')
    ? activeTimelineKey.slice('branch:'.length)
    : 'active'
  const { messages } = loadArchiveTimelineMessages(archiveDir, activeTimelineKey)
  const session = { ...(manifest.session ?? {}), activeBranchId }
  return {
    version: 1,
    session,
    timelines: [{ key: activeTimelineKey, messages }],
  }
}

/** 载入某 timeline 的消息（按 chunk.start 排序拼接）——对账支路自读磁盘，不复用转换器私有函数。 */
function loadArchiveTimelineMessages(archiveDir, activeKey) {
  const messagesDir = join(archiveDir, 'messages')
  const chunks = []
  for (const file of collectJsonFilesRecursive(messagesDir)) {
    let chunk
    try {
      chunk = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    const key = typeof chunk.timelineKey === 'string' ? chunk.timelineKey : ''
    if (key === activeKey) chunks.push(chunk)
  }
  chunks.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
  const messages = []
  for (const chunk of chunks) for (const m of chunk.messages ?? []) messages.push(m)
  return { messages }
}

function collectJsonFilesRecursive(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectJsonFilesRecursive(full, out)
    else if (entry.name.endsWith('.json')) out.push(full)
  }
  return out
}

/** 把一组 draft 喂进裸 SessionStore（确定性端口），返回 getEntries 的规范字节——「现存快照直投」基准。 */
async function directProjectionBytes(sessionId, drafts, ledgerDir) {
  const store = new SessionStore(deterministicMirrorDeps(ledgerDir))
  const ledger = await store.create(sessionId)
  for (const draft of drafts) await ledger.append(draft)
  const bytes = canonicalJsonStringify(ledger.getEntries())
  await ledger.close()
  return bytes
}

/** 单会话对账：影子镜像账本 vs 现存快照直投，逐字节比较 + drift 分类。 */
async function reconcileRealSession(sessionDir, mirrorRoot, expectedRoot) {
  const id = sessionDir.split('/').filter(Boolean).pop()
  const archiveDir = join(sessionDir, 'archive')
  const manifestPath = join(archiveDir, 'manifest.json')
  if (!existsSync(manifestPath)) return { sessionId: id, drift: 'skipped', detail: 'no manifest' }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    return { sessionId: id, drift: 'error', detail: `manifest parse: ${error?.message ?? error}` }
  }
  const sessionId = manifest.sessionId ?? id

  // 现存快照直投基准：同一投影权威（经转换器）→ 裸 SessionStore。
  const converted = convertSessionToLedgerDrafts(sessionDir)
  const expectedLedgerDir = join(expectedRoot, sanitize(sessionId))
  mkdirp(expectedLedgerDir)
  let expectedBytes
  try {
    expectedBytes = await directProjectionBytes(sessionId, converted.drafts, expectedLedgerDir)
  } catch (error) {
    return { sessionId, drift: 'error', detail: `direct projection: ${error?.message ?? error}`, gaps: converted.gaps }
  }

  // 影子代码路径：重建快照 → 喂真实 ChatLedgerMirror → 读回账本字节。
  const mirrorLedgerDir = join(mirrorRoot, sanitize(sessionId))
  mkdirp(mirrorLedgerDir)
  const mirrorDeps = deterministicMirrorDeps(mirrorLedgerDir)
  const mirror = new ChatLedgerMirror(mirrorDeps)
  let mirrorBytes
  try {
    const snapshot = reconstructSnapshotFromArchive(archiveDir, manifest)
    await mirror.mirrorSnapshot(sessionId, snapshot)
    await mirror.close()
    const read = await readLedgerFile(mirrorDeps.locator.resolveLedgerPath(sessionId))
    mirrorBytes = canonicalJsonStringify(read.entries)
  } catch (error) {
    return { sessionId, drift: 'error', detail: `shadow mirror: ${error?.message ?? error}`, gaps: converted.gaps }
  }

  if (mirrorBytes === expectedBytes)
    return { sessionId, drift: 'none', draftCount: converted.drafts.length, gaps: converted.gaps }

  return {
    sessionId,
    ...classifyDrift(mirrorBytes, expectedBytes),
    gaps: converted.gaps,
  }
}

/** drift 分类：条目数差异 / 内容差异（定位首个分歧条目）。 */
function classifyDrift(mirrorBytes, expectedBytes) {
  let mirrorEntries = []
  let expectedEntries = []
  try {
    mirrorEntries = JSON.parse(mirrorBytes)
    expectedEntries = JSON.parse(expectedBytes)
  } catch {
    return { drift: 'content', detail: 'unparseable ledger bytes' }
  }
  if (mirrorEntries.length !== expectedEntries.length)
    return {
      drift: 'entry-count',
      detail: `mirror ${mirrorEntries.length} entries vs expected ${expectedEntries.length}`,
    }
  for (let i = 0; i < mirrorEntries.length; i += 1) {
    if (canonicalJsonStringify(mirrorEntries[i]) !== canonicalJsonStringify(expectedEntries[i]))
      return { drift: 'content', detail: `first divergent entry at index ${i}` }
  }
  return { drift: 'content', detail: 'byte mismatch without structural divergence' }
}

/** 影子模式代码路径 harness：构造 ChatService 级保存调用序列 + 压缩，喂真实镜像并断言。 */
async function runShadowCodePathHarness(baseDir) {
  const ledgerDir = join(baseDir, 'shadow-harness')
  mkdirp(ledgerDir)
  const deps = deterministicMirrorDeps(ledgerDir)
  const mirror = new ChatLedgerMirror(deps)
  const sessionId = 'shadow-harness'

  const userMsg = (id, text) => ({ id, role: 'user', timestamp: 1, blocks: [{ type: 'text', text }] })
  const toolMsg = (id, text, tool) => ({
    id,
    role: 'assistant',
    timestamp: 1,
    blocks: [
      { type: 'text', text },
      { type: 'tool-call', toolCallId: `${id}-c`, toolName: tool, args: {}, result: `${tool} done` },
    ],
  })
  const snapshotOf = (messages) => ({
    version: 1,
    session: { activeBranchId: 'active' },
    timelines: [{ key: 'branch:active', messages }],
  })

  const m0 = userMsg('m0', 'first user turn')
  const m1 = toolMsg('m1', 'assistant with tool', 'ws_read')
  const m2 = userMsg('m2', 'second user turn')
  const m3 = toolMsg('m3', 'assistant again', 'ws_edit')

  // 增量保存序列：每次全量快照，镜像按 id 去重只追加新消息（旁路追加、单调去重）。
  await mirror.mirrorSnapshot(sessionId, snapshotOf([m0]))
  await mirror.mirrorSnapshot(sessionId, snapshotOf([m0, m1]))
  await mirror.mirrorSnapshot(sessionId, snapshotOf([m0, m1, m2, m3]))
  // 重复喂同一快照——去重应零新增。
  await mirror.mirrorSnapshot(sessionId, snapshotOf([m0, m1, m2, m3]))

  // 压缩产物入账本：折叠 m0/m1，CompactionEntry 摘要落盘。
  mirror.recordCompaction({
    sessionId,
    summary: 'SUMMARY-OF-M0-M1',
    replacedSourceMessageIds: ['m0', 'm1'],
  })
  await mirror.flush()
  await mirror.close()

  // 读回账本，断言影子代码路径行为。
  const read = await readLedgerFile(deps.locator.resolveLedgerPath(sessionId))
  const entries = read.entries
  const messageEntries = entries.filter((e) => e.type === 'message')
  const toolResultEntries = messageEntries.filter(
    (e) => Array.isArray(e.message?.content) && e.message.content.some((p) => p.type === 'tool-result')
  )
  const compactionEntries = entries.filter((e) => e.type === 'compaction')
  const compaction = compactionEntries[0]

  // 直投基准（同投影权威，无去重压力）：4 条消息应产 4 assistant/user 消息 + 2 tool-result 消息。
  const source = chatSaveSnapshotToProjectionSource(sessionId, snapshotOf([m0, m1, m2, m3]))
  const direct = projectChatSessionToLedgerDrafts(source)
  const directMessageDrafts = direct.drafts.filter((d) => d.type === 'message').length

  // buildContextEntries 折叠断言：需重开账本拿 handle。
  const store = new SessionStore(deps)
  const reopened = await store.open(sessionId)
  const context = reopened.buildContextEntries()
  await reopened.close()
  const contextTypes = context.map((e) => e.type)
  const contextHasSummary = context.some(
    (e) => e.type === 'compaction' && e.summary === 'SUMMARY-OF-M0-M1'
  )
  // 被折叠的 m0（首条 user message entry）应从上下文剔除。
  const m0EntryId = messageEntries[0]?.id
  const m0FoldedOut = m0EntryId ? !context.some((e) => e.id === m0EntryId) : false

  const checks = [
    { name: 'dedup-no-duplicate-appends', pass: messageEntries.length === directMessageDrafts, detail: `messageEntries=${messageEntries.length} expected=${directMessageDrafts}` },
    { name: 'tool-result-mirrored', pass: toolResultEntries.length === 2, detail: `toolResultEntries=${toolResultEntries.length}` },
    { name: 'compaction-entry-persisted', pass: compactionEntries.length === 1 && compaction?.summary === 'SUMMARY-OF-M0-M1', detail: `compactionEntries=${compactionEntries.length} summary=${compaction?.summary ?? 'none'}` },
    { name: 'compaction-replaced-ids-resolved', pass: Array.isArray(compaction?.replacedEntryIds) && compaction.replacedEntryIds.length >= 2, detail: `replacedEntryIds=${JSON.stringify(compaction?.replacedEntryIds ?? [])}` },
    { name: 'context-folds-summary', pass: contextHasSummary && m0FoldedOut, detail: `hasSummary=${contextHasSummary} m0FoldedOut=${m0FoldedOut} contextTypes=[${contextTypes}]` },
  ]
  return { name: 'shadow-code-path-harness', checks, pass: checks.every((c) => c.pass), entryCount: entries.length }
}

// ── 阶段 C：读路径装配器（读时保险）harness ──────────────────────────────────────
//
// 驱动**真实 SessionLedgerReadAssembler 的 verify 模式代码路径**：先经影子镜像写账本，再让装配器读账本
// 重建投影 vs 现存快照逐字节对比，断言：一致 serve / authoritative 声明权威 / **人工注入 drift 自动回落** /
// **缺席账本回退（不算 drift）** / off 零读 / 尾窗对齐 / 遥测计数 / drift 必 Log.error。附 backfill 幂等。

/** 只用简单 user 消息（每条投影恰 1 draft），让尾对齐断言不受工具消息双 draft 组干扰。 */
function userTurn(id, text) {
  return { id, role: 'user', timestamp: 1, blocks: [{ type: 'text', text }] }
}

function readSnapshotOf(messages) {
  return { version: 1, session: { activeBranchId: 'active' }, timelines: [{ key: 'branch:active', messages }] }
}

/** 用影子镜像把一组消息写成账本（确定性端口），供装配器读回。 */
async function seedLedgerViaMirror(ledgerDir, sessionId, messages) {
  const mirror = new ChatLedgerMirror(deterministicMirrorDeps(ledgerDir))
  await mirror.mirrorSnapshot(sessionId, readSnapshotOf(messages))
  await mirror.flush()
  await mirror.close()
}

/** 账本只读读取源（harness 侧实现装配器注入端口；与镜像共用 ledgerDir）。 */
function makeReadSource(ledgerDir) {
  return {
    async read(sessionId) {
      const path = join(ledgerDir, `${sanitize(sessionId)}.jsonl`)
      if (!existsSync(path)) return { present: false, entries: [] }
      const read = await readLedgerFile(path)
      return { present: true, entries: read.entries }
    },
  }
}

/** 建一个装配器：与镜像共用 ledgerDir，注入固定开关 + 捕获式 log（断言 drift 必 Log.error）。 */
function makeAssembler(ledgerDir, mode, captured) {
  return new SessionLedgerReadAssembler({
    source: makeReadSource(ledgerDir),
    resolveMode: () => mode,
    log: { error: (message, detail) => captured.push({ message, detail }) },
    now: () => 1_700_000_000_000,
  })
}

async function runReadPathHarness(baseDir) {
  const checks = []
  const add = (name, pass, detail) => checks.push({ name, pass: !!pass, detail })

  // 1) verify 一致：serve 快照、权威留快照、零 drift。
  {
    const dir = join(baseDir, 'verify-consistent')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a'), userTurn('m1', 'b')])
    const asm = makeAssembler(dir, 'verify', captured)
    const out = await asm.verifyRead('s', readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b')]))
    const t = asm.telemetrySnapshot()
    add(
      'verify-consistent-serves-snapshot',
      out.decision === 'served-snapshot' && out.drift === 'none' && out.authoritative === false &&
        out.ledgerPresent === true && t.driftTotal === 0 && captured.length === 0,
      `decision=${out.decision} drift=${out.drift} authoritative=${out.authoritative} driftTotal=${t.driftTotal} logs=${captured.length}`
    )
  }

  // 2) authoritative 一致：把账本声明为权威源，ledgerEntries 非空。
  {
    const dir = join(baseDir, 'authoritative-consistent')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a'), userTurn('m1', 'b')])
    const asm = makeAssembler(dir, 'authoritative', captured)
    const out = await asm.verifyRead('s', readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b')]))
    add(
      'authoritative-consistent-serves-ledger',
      out.decision === 'served-ledger' && out.authoritative === true && out.drift === 'none' &&
        Array.isArray(out.ledgerEntries) && out.ledgerEntries.length === 2 && captured.length === 0,
      `decision=${out.decision} authoritative=${out.authoritative} ledgerEntries=${out.ledgerEntries.length} logs=${captured.length}`
    )
  }

  // 3) 人工注入 content drift（verify）：自动回落快照 + Log.error + 计数。
  {
    const dir = join(baseDir, 'drift-content')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a'), userTurn('m1', 'b')])
    const asm = makeAssembler(dir, 'verify', captured)
    // 同 id 但正文改动 → 逐字节内容 drift。
    const out = await asm.verifyRead('s', readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'B-CHANGED')]))
    const t = asm.telemetrySnapshot()
    add(
      'drift-content-falls-back',
      out.decision === 'drift-fallback' && out.drift === 'content' && out.authoritative === false &&
        t.driftTotal === 1 && t.byDrift.content === 1 && captured.length >= 1,
      `decision=${out.decision} drift=${out.drift} driftTotal=${t.driftTotal} logs=${captured.length}`
    )
  }

  // 4) 人工注入 entry-count drift（账本落后于快照）：自动回落 + 计数。
  {
    const dir = join(baseDir, 'drift-count')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a')])
    const asm = makeAssembler(dir, 'verify', captured)
    const out = await asm.verifyRead('s', readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b')]))
    add(
      'drift-entry-count-falls-back',
      out.decision === 'drift-fallback' && out.drift === 'entry-count' && out.authoritative === false &&
        captured.length >= 1,
      `decision=${out.decision} drift=${out.drift} logs=${captured.length}`
    )
  }

  // 5) authoritative 档遇 drift 仍强制回落快照（数据完整性 > 开关）。
  {
    const dir = join(baseDir, 'drift-authoritative')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a'), userTurn('m1', 'b')])
    const asm = makeAssembler(dir, 'authoritative', captured)
    const out = await asm.verifyRead('s', readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'B-CHANGED')]))
    add(
      'authoritative-drift-forces-snapshot',
      out.decision === 'drift-fallback' && out.authoritative === false && out.drift === 'content',
      `decision=${out.decision} authoritative=${out.authoritative} drift=${out.drift}`
    )
  }

  // 6) 缺席账本回退：无账本文件 → no-ledger，**不算 drift**。
  {
    const dir = join(baseDir, 'absent')
    mkdirp(dir)
    const captured = []
    const asm = makeAssembler(dir, 'verify', captured)
    const out = await asm.verifyRead('never-mirrored', readSnapshotOf([userTurn('m0', 'a')]))
    const t = asm.telemetrySnapshot()
    add(
      'absent-ledger-not-drift',
      out.decision === 'no-ledger' && out.drift === 'none' && out.ledgerPresent === false &&
        t.driftTotal === 0 && t.byDecision['no-ledger'] === 1 && captured.length === 0,
      `decision=${out.decision} drift=${out.drift} present=${out.ledgerPresent} driftTotal=${t.driftTotal}`
    )
  }

  // 7) off 档零读：即使账本与快照会 drift，也不读、不记 drift。
  {
    const dir = join(baseDir, 'off')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a')])
    const asm = makeAssembler(dir, 'off', captured)
    const out = await asm.verifyRead('s', readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b')]))
    const t = asm.telemetrySnapshot()
    add(
      'off-mode-disabled-no-read',
      out.decision === 'disabled' && out.drift === 'none' && out.ledgerPresent === false &&
        t.driftTotal === 0 && captured.length === 0,
      `decision=${out.decision} drift=${out.drift} driftTotal=${t.driftTotal}`
    )
  }

  // 8) 尾窗对齐：账本持全量转录，现存快照只是活跃 timeline 尾窗 → 尾对齐仍判一致。
  {
    const dir = join(baseDir, 'tail-window')
    mkdirp(dir)
    const captured = []
    const full = [userTurn('m0', 'a'), userTurn('m1', 'b'), userTurn('m2', 'c'), userTurn('m3', 'd')]
    await seedLedgerViaMirror(dir, 's', full)
    const asm = makeAssembler(dir, 'verify', captured)
    // 快照仅尾窗 [m2, m3]（rehydrate 尾窗语义）。
    const out = await asm.verifyRead('s', readSnapshotOf([userTurn('m2', 'c'), userTurn('m3', 'd')]))
    add(
      'tail-window-consistent',
      out.decision === 'served-snapshot' && out.drift === 'none' && captured.length === 0,
      `decision=${out.decision} drift=${out.drift} logs=${captured.length}`
    )
  }

  // 9) 现存快照记录（rehydrate 形状）经 chatSessionRecordToProjectionSnapshot 归一化后一致。
  {
    const dir = join(baseDir, 'record-snapshot')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a'), userTurn('m1', 'b')])
    const asm = makeAssembler(dir, 'verify', captured)
    // 模拟 StateStore.rehydrateSessionForRenderer 的产物：扁平会话记录（activeBranchId + messages）。
    const record = { id: 's', activeBranchId: 'active', messages: [userTurn('m0', 'a'), userTurn('m1', 'b')] }
    const out = await asm.verifyRead('s', chatSessionRecordToProjectionSnapshot(record))
    add(
      'record-to-snapshot-consistent',
      out.decision === 'served-snapshot' && out.drift === 'none',
      `decision=${out.decision} drift=${out.drift}`
    )
  }

  return { name: 'read-path-assembler-harness', checks, pass: checks.every((c) => c.pass) }
}

// ── backfill：把存量会话经投影权威补写账本（幂等）────────────────────────────────

/**
 * 幂等补写：账本已有非空 entry → 跳过（幂等 no-op）；否则经投影权威把 drafts 写成账本。
 * 返回 { wrote, skipped }。存量会话补写用 legacy-converter 出 drafts；本函数只管写入纪律。
 */
async function backfillSessionLedger(ledgerDir, sessionId, drafts) {
  const path = join(ledgerDir, `${sanitize(sessionId)}.jsonl`)
  const existing = await readLedgerFile(path)
  if (existing.entries.length > 0) return { wrote: 0, skipped: true }
  const store = new SessionStore(deterministicMirrorDeps(ledgerDir))
  const ledger = await store.create(sessionId)
  for (const draft of drafts) await ledger.append(draft)
  await ledger.close()
  return { wrote: drafts.length, skipped: false }
}

async function runBackfillIdempotency(baseDir) {
  const checks = []
  const add = (name, pass, detail) => checks.push({ name, pass: !!pass, detail })

  // 合成会话经投影权威出 drafts。
  const dir = join(baseDir, 'backfill')
  mkdirp(dir)
  const sessionId = 'backfill-s'
  const source = chatSaveSnapshotToProjectionSource(
    sessionId,
    readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b'), userTurn('m2', 'c')])
  )
  const drafts = projectChatSessionToLedgerDrafts(source).drafts

  const first = await backfillSessionLedger(dir, sessionId, drafts)
  const afterFirst = canonicalJsonStringify((await readLedgerFile(join(dir, `${sanitize(sessionId)}.jsonl`))).entries)
  const second = await backfillSessionLedger(dir, sessionId, drafts)
  const afterSecond = canonicalJsonStringify((await readLedgerFile(join(dir, `${sanitize(sessionId)}.jsonl`))).entries)

  add(
    'backfill-first-writes',
    first.wrote === drafts.length && first.skipped === false,
    `wrote=${first.wrote} skipped=${first.skipped}`
  )
  add(
    'backfill-second-idempotent-noop',
    second.wrote === 0 && second.skipped === true,
    `wrote=${second.wrote} skipped=${second.skipped}`
  )
  add(
    'backfill-bytes-identical-across-runs',
    afterFirst === afterSecond && afterFirst.length > 0,
    `identical=${afterFirst === afterSecond}`
  )

  // 真实会话补写幂等（存量数据存在时）：转换器出 drafts → 两遍补写字节一致。
  const realDirs = listRealSessionDirs().slice(0, 5)
  let realChecked = 0
  let realIdempotent = 0
  const realDir = join(baseDir, 'backfill-real')
  mkdirp(realDir)
  for (const sessionDir of realDirs) {
    const converted = convertSessionToLedgerDrafts(sessionDir)
    if (!converted.convertible || converted.drafts.length === 0) continue
    realChecked += 1
    await backfillSessionLedger(realDir, converted.sessionId, converted.drafts)
    const a = canonicalJsonStringify((await readLedgerFile(join(realDir, `${sanitize(converted.sessionId)}.jsonl`))).entries)
    const again = await backfillSessionLedger(realDir, converted.sessionId, converted.drafts)
    const b = canonicalJsonStringify((await readLedgerFile(join(realDir, `${sanitize(converted.sessionId)}.jsonl`))).entries)
    if (again.skipped && a === b) realIdempotent += 1
  }
  add(
    'backfill-real-sessions-idempotent',
    realChecked === realIdempotent,
    `${realIdempotent}/${realChecked} real sessions idempotent`
  )

  return { name: 'backfill-idempotency', checks, pass: checks.every((c) => c.pass) }
}

async function runReadPath() {
  mkdirp(SCRATCH_ROOT)
  const harnessRoot = join(SCRATCH_ROOT, 'readpath')
  mkdirp(harnessRoot)

  const readPath = await runReadPathHarness(join(harnessRoot, 'assembler'))
  const backfill = await runBackfillIdempotency(join(harnessRoot, 'backfill'))
  const overall = readPath.pass && backfill.pass

  const report = {
    runId: RUN_ID,
    mode: 'readpath',
    dataRoot: DATA_SESSIONS_DIR,
    readPathAssembler: readPath,
    backfillIdempotency: backfill,
    overall: overall ? 'PASS' : 'FAIL',
  }
  writeFileSync(join(SCRATCH_ROOT, 'readpath-report.json'), JSON.stringify(report, null, 2))

  const line = (s) => process.stdout.write(`${s}\n`)
  line('')
  line('══ 会话账本读路径装配器 harness（阶段 C）══')
  line(`run: ${RUN_ID}`)
  line(`scratch: ${SCRATCH_ROOT}`)
  line('')
  line('读时保险装配器（verify 模式代码路径 + 回落矩阵）:')
  for (const c of readPath.checks) line(`  ${c.pass ? '✓' : '✗'} ${c.name} — ${c.detail}`)
  line('')
  line('backfill 幂等:')
  for (const c of backfill.checks) line(`  ${c.pass ? '✓' : '✗'} ${c.name} — ${c.detail}`)
  line('')
  line(`报告: ${join(SCRATCH_ROOT, 'readpath-report.json')}`)
  line(`总判定: ${report.overall}`)
  line('')

  return overall
}

async function runReconcile(maxSessions) {
  mkdirp(SCRATCH_ROOT)
  const mirrorRoot = join(SCRATCH_ROOT, 'reconcile-mirror')
  const expectedRoot = join(SCRATCH_ROOT, 'reconcile-expected')
  const harnessRoot = join(SCRATCH_ROOT, 'reconcile-harness')
  mkdirp(mirrorRoot)
  mkdirp(expectedRoot)
  mkdirp(harnessRoot)

  const realDirs = listRealSessionDirs().slice(0, maxSessions)
  const results = []
  for (const dir of realDirs) {
    results.push(await reconcileRealSession(dir, mirrorRoot, expectedRoot))
  }

  const shadowHarness = await runShadowCodePathHarness(harnessRoot)

  const driftBuckets = new Map()
  for (const r of results) {
    driftBuckets.set(r.drift, (driftBuckets.get(r.drift) ?? 0) + 1)
  }
  const gapAgg = aggregateGaps(results.filter((r) => Array.isArray(r.gaps)).map((r) => ({ gaps: r.gaps })))
  const cleanCount = driftBuckets.get('none') ?? 0
  const overall = cleanCount === results.filter((r) => r.drift !== 'skipped').length && shadowHarness.pass

  const report = {
    runId: RUN_ID,
    mode: 'reconcile',
    dataRoot: DATA_SESSIONS_DIR,
    sessions: { total: results.length, drift: Object.fromEntries(driftBuckets) },
    driftDetails: results
      .filter((r) => r.drift !== 'none' && r.drift !== 'skipped')
      .map((r) => ({ sessionId: r.sessionId, drift: r.drift, detail: r.detail })),
    shadowCodePath: shadowHarness,
    shapeGaps: gapAgg,
    compactionSourceClosure:
      'session:no-compaction-source 缺口由阶段 B 从源头堵上：ContextViewCompactionService 生成压缩视图时' +
      '经影子镜像写 CompactionEntry（见 shadow-code-path-harness 的 compaction-entry-persisted 断言）；' +
      '历史存档预于本改动，自然仍在本清单登记该缺口。',
    overall: overall ? 'PASS' : 'FAIL',
  }
  writeFileSync(join(SCRATCH_ROOT, 'reconcile-report.json'), JSON.stringify(report, null, 2))

  const line = (s) => process.stdout.write(`${s}\n`)
  line('')
  line('══ SessionStore 影子双写对账（阶段 B）══')
  line(`run: ${RUN_ID}`)
  line(`data root: ${DATA_SESSIONS_DIR}`)
  line(`scratch: ${SCRATCH_ROOT}`)
  line('')
  line(`真实数据回放对账: ${results.length} 会话`)
  for (const [drift, count] of [...driftBuckets.entries()].sort((a, b) => b[1] - a[1])) {
    line(`  · drift=${drift}: ${count}`)
  }
  const drifted = results.filter((r) => r.drift !== 'none' && r.drift !== 'skipped')
  if (drifted.length > 0) {
    line('  drift 明细:')
    for (const r of drifted.slice(0, 20)) line(`    ✗ ${r.sessionId} [${r.drift}] ${r.detail}`)
  }
  line('')
  line('影子模式代码路径 harness:')
  for (const c of shadowHarness.checks) line(`  ${c.pass ? '✓' : '✗'} ${c.name} — ${c.detail}`)
  line('')
  line('形状缺口清单（转换器同规则，非 wire 块归 CustomEntry）:')
  for (const g of gapAgg) {
    line(`  · ${g.kind}  [${g.sessions} 会话 / ${g.occurrences} 次]`)
    line(`      ${g.detail}`)
  }
  line('')
  line(`报告: ${join(SCRATCH_ROOT, 'reconcile-report.json')}`)
  line(`总判定: ${report.overall}`)
  line('')

  return overall
}

/** 解析子命令：`reconcile [n]` / `readpath` / `verify [n]` / `[n]`（默认 verify）。 */
function parseInvocation(argv) {
  const [first, second] = argv
  if (first === 'readpath') return { mode: 'readpath', maxSessions: Infinity }
  if (first === 'reconcile' || first === 'verify')
    return { mode: first, maxSessions: Number(second ?? Infinity) }
  return { mode: 'verify', maxSessions: Number(first ?? Infinity) }
}

async function main() {
  const { mode, maxSessions } = parseInvocation(process.argv.slice(2))
  let overall
  if (mode === 'readpath') overall = await runReadPath()
  else if (mode === 'reconcile') overall = await runReconcile(maxSessions)
  else overall = await runVerify(maxSessions)
  process.exit(overall ? 0 : 1)
}

await main()
