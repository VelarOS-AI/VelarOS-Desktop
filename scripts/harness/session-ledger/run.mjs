// 用途：SessionStore 树形账本引擎的**存储级验证 harness**（WS2 阶段 A）+ **影子双写对账**（阶段 B）。
//       阶段 A（默认 / `verify`）：从 .velaros/data/ 拷贝真实会话，逐会话「转换→写账本→重读→buildContextEntries→
//       逐字节对比」+ append 幂等/branch/压缩边界/尾行恢复四属性电池，产出通过率 + 形状缺口清单。
//       阶段 B（`reconcile`）：对拷贝的真实数据回放对账「账本重建投影(经影子镜像代码路径) vs 现存快照直投」
//       + harness 级驱动影子模式代码路径（构造 ChatService 级保存调用序列 + 压缩，喂真实 ChatLedgerMirror）。
//       纯验证、零生产接线。
//
// 运行：bun scripts/harness/session-ledger/run.mjs [verify] [maxSessions]   # 阶段 A（默认）
//       bun scripts/harness/session-ledger/run.mjs reconcile [maxSessions]  # 阶段 B 影子双写对账
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// kernel 簇独立发布后经 registry 安装的 dist 门面导入，不再走其它仓的 src 深路径。
import {
  canonicalJsonStringify,
  completeLineByteLength,
  isSnapshotComparableEntry,
  readLedgerFile,
  SessionStore,
  truncateLedgerToEntryCount,
} from '@velaros-ai/agent'

import {
  ChatLedgerMirror,
  chatSaveSnapshotToProjectionSource,
} from '../../../src/main/chat/ledger/ChatLedgerMirror.ts'
import { projectChatSessionToLedgerDrafts } from '../../../src/main/chat/ledger/chatSessionLedgerProjection.ts'
import { deriveSidecarPath } from '../../../src/main/chat/ledger/mirrorSidecar.ts'
import {
  chatSessionRecordToProjectionSnapshot,
  SessionLedgerReadAssembler,
} from '../../../src/main/chat/ledger/SessionLedgerReadAssembler.ts'
import { createSessionLedgerReadSource } from '../../../src/main/storage/chat/sessionLedgerReadSource.ts'
import { createMirrorSidecarStore } from '../../../src/main/storage/chat/sessionLedgerSidecarStore.ts'

import { convertSessionToLedgerDrafts } from './session-archive-reader.mjs'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const DATA_SESSIONS_DIR = join(REPO_ROOT, '.velaros', 'data', 'storage', 'chat', 'sessions')
const RUN_ID = new Date().toISOString().replace(/[:.]/gu, '-')
// scratch 根：仓内 gitignored 目录（对齐 agent-lab 的 artifacts/ 先例），运行产物不脏工作树。
const SCRATCH_ROOT = join(REPO_ROOT, 'scripts', 'harness', 'session-ledger', 'runs', RUN_ID)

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
  await led.branch(a.id) // branch 现入写队列（P1-10），必须 await 以在读 currentLeaf 前生效
  const d = await led.append({ type: 'message', message: { role: 'assistant', content: 'D' } })
  const e = await led.append({ type: 'message', message: { role: 'user', content: 'E' } })
  const leaves = new Set(led.getTree().leafIds)
  const eLineage = led.buildContextEntries().map((x) => x.id)
  await led.branch(c.id)
  const cLineage = led.buildContextEntries().map((x) => x.id)
  await led.branch(e.id)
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
  const comp = await led.append({
    type: 'compaction',
    summary: 'SUMMARY-OF-AB',
    replacedEntryIds: [a.id, b.id],
  })
  const ctx = led.buildContextEntries()
  await led.close()

  const ids = ctx.map((x) => x.id)
  const aAbsent = !ids.includes(a.id)
  const bAbsent = !ids.includes(b.id)
  const summaryEntry = ctx.find((x) => x.id === comp.id)
  const summaryPresent =
    summaryEntry?.type === 'compaction' && summaryEntry.summary === 'SUMMARY-OF-AB'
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
  await reopened.append({
    type: 'message',
    message: { role: 'assistant', content: 'after-repair' },
  })
  await reopened.close()
  const finalRead = await readLedgerFile(path)
  const contextOk = reopened.buildContextEntries !== undefined

  const pass =
    recoveredCount === 4 &&
    warned &&
    finalRead.entries.length === 5 &&
    !finalRead.truncatedTail &&
    contextOk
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
        agg.set(gap.kind, {
          kind: gap.kind,
          detail: gap.detail,
          sessions: 1,
          occurrences: gap.count,
        })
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
// 对账复用同一投影权威（session archive reader → projectChatSessionToLedgerDrafts）。
// 与逐字节对比逻辑（canonicalJsonStringify）。两条支路：
//   1) 真实数据回放对账：从磁盘存档重建 ChatSessionStateSaveSnapshot，喂**真实 ChatLedgerMirror** 的
//      影子代码路径 → 账本重建投影；与「现存快照直投」（同一投影权威直接喂裸 SessionStore）逐字节对比。
//   2) 影子模式代码路径 harness 驱动：构造 ChatService 级增量保存调用序列 + 压缩产物，喂镜像，断言去重、
//      CompactionEntry 落盘、buildContextEntries 折叠——非 UI E2E。

/** 影子镜像用的确定性端口（固定步进时钟 + 序号 id + 真实 fs sidecar store），让账本字节可复现、可与直投逐字节对比。 */
function deterministicMirrorDeps(ledgerDir) {
  let seq = 0
  const locator = { resolveLedgerPath: (id) => join(ledgerDir, `${sanitize(id)}.jsonl`) }
  return {
    locator,
    now: () => 1_700_000_000_000 + seq,
    nextEntryId: () => `e${(seq++).toString().padStart(6, '0')}`,
    sidecarStore: createMirrorSidecarStore(locator),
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

/**
 * 对账两侧对称归一（P1-5 分类单源）：
 *   - 只留「快照投影可对照」的 entry（排除账本独有的 session-info 头 / governance 产物）；
 *   - 剥 engine 分配字段（id/parentId/createdAt）——镜像写 session-info 头会把下游 entry 的 id/parentId
 *     整体偏移一位，对照转录**内容**而非 engine 身份，与读装配器 stripEngineFields 同规则。
 */
function comparableBytes(entries) {
  const drafts = entries.filter(isSnapshotComparableEntry).map((entry) => {
    const draft = { ...entry }
    delete draft.id
    delete draft.parentId
    delete draft.createdAt
    return draft
  })
  return canonicalJsonStringify(drafts)
}

/** 把一组 draft 喂进裸 SessionStore（确定性端口），返回 getEntries 的可对照规范字节——「现存快照直投」基准。 */
async function directProjectionBytes(sessionId, drafts, ledgerDir) {
  const store = new SessionStore(deterministicMirrorDeps(ledgerDir))
  const ledger = await store.create(sessionId)
  for (const draft of drafts) await ledger.append(draft)
  const bytes = comparableBytes(ledger.getEntries())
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
    return {
      sessionId,
      drift: 'error',
      detail: `direct projection: ${error?.message ?? error}`,
      gaps: converted.gaps,
    }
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
    // 与直投基准对称过滤（P1-5）：镜像会写 session-info 头 entry，直投不写；对照只比转录可对照段。
    mirrorBytes = comparableBytes(read.entries)
  } catch (error) {
    return {
      sessionId,
      drift: 'error',
      detail: `shadow mirror: ${error?.message ?? error}`,
      gaps: converted.gaps,
    }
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

  const userMsg = (id, text) => ({
    id,
    role: 'user',
    timestamp: 1,
    blocks: [{ type: 'text', text }],
  })
  const toolMsg = (id, text, tool) => ({
    id,
    role: 'assistant',
    timestamp: 1,
    blocks: [
      { type: 'text', text },
      {
        type: 'tool-call',
        toolCallId: `${id}-c`,
        toolName: tool,
        args: {},
        result: `${tool} done`,
      },
    ],
  })
  const snapshotOf = (messages) => ({
    version: 1,
    session: { activeBranchId: 'active' },
    timelines: [{ key: 'branch:active', messages }],
  })

  const m0 = userMsg('m0', 'first user turn')
  const m1 = toolMsg('m1', 'assistant with tool', 'project:read')
  const m2 = userMsg('m2', 'second user turn')
  const m3 = toolMsg('m3', 'assistant again', 'project:edit')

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
    (e) =>
      Array.isArray(e.message?.content) && e.message.content.some((p) => p.type === 'tool-result')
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
    {
      name: 'dedup-no-duplicate-appends',
      pass: messageEntries.length === directMessageDrafts,
      detail: `messageEntries=${messageEntries.length} expected=${directMessageDrafts}`,
    },
    {
      name: 'tool-result-mirrored',
      pass: toolResultEntries.length === 2,
      detail: `toolResultEntries=${toolResultEntries.length}`,
    },
    {
      name: 'compaction-entry-persisted',
      pass: compactionEntries.length === 1 && compaction?.summary === 'SUMMARY-OF-M0-M1',
      detail: `compactionEntries=${compactionEntries.length} summary=${compaction?.summary ?? 'none'}`,
    },
    {
      name: 'compaction-replaced-ids-resolved',
      pass: Array.isArray(compaction?.replacedEntryIds) && compaction.replacedEntryIds.length >= 2,
      detail: `replacedEntryIds=${JSON.stringify(compaction?.replacedEntryIds ?? [])}`,
    },
    {
      name: 'context-folds-summary',
      pass: contextHasSummary && m0FoldedOut,
      detail: `hasSummary=${contextHasSummary} m0FoldedOut=${m0FoldedOut} contextTypes=[${contextTypes}]`,
    },
  ]
  return {
    name: 'shadow-code-path-harness',
    checks,
    pass: checks.every((c) => c.pass),
    entryCount: entries.length,
  }
}

// ── 阶段 C：读路径装配器（读时保险）harness ──────────────────────────────────────
//
// 驱动**真实 SessionLedgerReadAssembler 的 verify 模式代码路径**：先经影子镜像写账本，再让装配器读账本
// 重建投影 vs 现存快照逐字节对比，断言：一致 serve（权威恒是快照）/ **人工注入 drift 自动回落** /
// **缺席账本回退（不算 drift）** / off 零读 / 尾窗对齐 / 遥测计数 / drift 必 Log.error。附 backfill 幂等。

/** 只用简单 user 消息（每条投影恰 1 draft），让尾对齐断言不受工具消息双 draft 组干扰。 */
function userTurn(id, text) {
  return { id, role: 'user', timestamp: 1, blocks: [{ type: 'text', text }] }
}

function readSnapshotOf(messages) {
  return {
    version: 1,
    session: { activeBranchId: 'active' },
    timelines: [{ key: 'branch:active', messages }],
  }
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
      if (!existsSync(path)) return { present: false, entries: [], truncatedTail: false }
      const read = await readLedgerFile(path)
      return { present: true, entries: read.entries, truncatedTail: read.truncatedTail }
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
    const out = await asm.verifyRead(
      's',
      readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b')])
    )
    const t = asm.telemetrySnapshot()
    add(
      'verify-consistent-serves-snapshot',
      out.decision === 'served-snapshot' &&
        out.drift === 'none' &&
        out.ledgerPresent === true &&
        t.driftTotal === 0 &&
        captured.length === 0,
      `decision=${out.decision} drift=${out.drift} driftTotal=${t.driftTotal} logs=${captured.length}`
    )
  }

  // 2) 人工注入 content drift（verify）：自动回落快照 + Log.error + 计数。
  {
    const dir = join(baseDir, 'drift-content')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a'), userTurn('m1', 'b')])
    const asm = makeAssembler(dir, 'verify', captured)
    // 同 id 但正文改动 → 逐字节内容 drift。
    const out = await asm.verifyRead(
      's',
      readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'B-CHANGED')])
    )
    const t = asm.telemetrySnapshot()
    add(
      'drift-content-falls-back',
      out.decision === 'drift-fallback' &&
        out.drift === 'content' &&
        t.driftTotal === 1 &&
        t.byDrift.content === 1 &&
        captured.length >= 1,
      `decision=${out.decision} drift=${out.drift} driftTotal=${t.driftTotal} logs=${captured.length}`
    )
  }

  // 3) 人工注入 entry-count drift（账本落后于快照）：自动回落 + 计数（无论开关，数据完整性 > 开关）。
  {
    const dir = join(baseDir, 'drift-count')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a')])
    const asm = makeAssembler(dir, 'verify', captured)
    const out = await asm.verifyRead(
      's',
      readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b')])
    )
    add(
      'drift-entry-count-falls-back',
      out.decision === 'drift-fallback' && out.drift === 'entry-count' && captured.length >= 1,
      `decision=${out.decision} drift=${out.drift} logs=${captured.length}`
    )
  }

  // 4) 缺席账本回退：无账本文件 → no-ledger，**不算 drift**。
  {
    const dir = join(baseDir, 'absent')
    mkdirp(dir)
    const captured = []
    const asm = makeAssembler(dir, 'verify', captured)
    const out = await asm.verifyRead('never-mirrored', readSnapshotOf([userTurn('m0', 'a')]))
    const t = asm.telemetrySnapshot()
    add(
      'absent-ledger-not-drift',
      out.decision === 'no-ledger' &&
        out.drift === 'none' &&
        out.ledgerPresent === false &&
        t.driftTotal === 0 &&
        t.byDecision['no-ledger'] === 1 &&
        captured.length === 0,
      `decision=${out.decision} drift=${out.drift} present=${out.ledgerPresent} driftTotal=${t.driftTotal}`
    )
  }

  // 5) off 档零读：即使账本与快照会 drift，也不读、不记 drift。
  {
    const dir = join(baseDir, 'off')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a')])
    const asm = makeAssembler(dir, 'off', captured)
    const out = await asm.verifyRead(
      's',
      readSnapshotOf([userTurn('m0', 'a'), userTurn('m1', 'b')])
    )
    const t = asm.telemetrySnapshot()
    add(
      'off-mode-disabled-no-read',
      out.decision === 'disabled' &&
        out.drift === 'none' &&
        out.ledgerPresent === false &&
        t.driftTotal === 0 &&
        captured.length === 0,
      `decision=${out.decision} drift=${out.drift} driftTotal=${t.driftTotal}`
    )
  }

  // 6) 尾窗对齐：账本持全量转录，现存快照只是活跃 timeline 尾窗 → 尾对齐仍判一致。
  {
    const dir = join(baseDir, 'tail-window')
    mkdirp(dir)
    const captured = []
    const full = [
      userTurn('m0', 'a'),
      userTurn('m1', 'b'),
      userTurn('m2', 'c'),
      userTurn('m3', 'd'),
    ]
    await seedLedgerViaMirror(dir, 's', full)
    const asm = makeAssembler(dir, 'verify', captured)
    // 快照仅尾窗 [m2, m3]（rehydrate 尾窗语义）。
    const out = await asm.verifyRead(
      's',
      readSnapshotOf([userTurn('m2', 'c'), userTurn('m3', 'd')])
    )
    add(
      'tail-window-consistent',
      out.decision === 'served-snapshot' && out.drift === 'none' && captured.length === 0,
      `decision=${out.decision} drift=${out.drift} logs=${captured.length}`
    )
  }

  // 7) 现存快照记录（rehydrate 形状）经 chatSessionRecordToProjectionSnapshot 归一化后一致。
  {
    const dir = join(baseDir, 'record-snapshot')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'a'), userTurn('m1', 'b')])
    const asm = makeAssembler(dir, 'verify', captured)
    // 模拟 StateStore.rehydrateSessionForRenderer 的产物：扁平会话记录（activeBranchId + messages）。
    const record = {
      id: 's',
      activeBranchId: 'active',
      messages: [userTurn('m0', 'a'), userTurn('m1', 'b')],
    }
    const out = await asm.verifyRead('s', chatSessionRecordToProjectionSnapshot(record))
    add(
      'record-to-snapshot-consistent',
      out.decision === 'served-snapshot' && out.drift === 'none',
      `decision=${out.decision} drift=${out.drift}`
    )
  }

  // 8) 活跃 assistant 是演化草稿：读对照必须和镜像一样只比较终态前缀；运行结束后仍严格检出缺项。
  {
    const dir = join(baseDir, 'active-terminal-prefix')
    mkdirp(dir)
    const captured = []
    await seedLedgerViaMirror(dir, 's', [userTurn('m0', 'ask')])
    const asm = makeAssembler(dir, 'verify', captured)
    const messages = [uTurn('m0', 'ask'), aToolTurn('m1', 'working', 'system:read', false)]
    const active = await asm.verifyRead('s', snapOf(messages, false, 'running'))
    const completed = await asm.verifyRead('s', snapOf(messages, false, 'completed'))
    add(
      'active-read-compares-terminal-prefix-only',
      active.drift === 'none' && completed.drift === 'entry-count' && captured.length === 1,
      `active=${active.drift} completed=${completed.drift} logs=${captured.length}`
    )
  }

  return { name: 'read-path-assembler-harness', checks, pass: checks.every((c) => c.pass) }
}

// ── backfill：把存量会话经投影权威补写账本（幂等）────────────────────────────────

/**
 * 幂等补写：账本已有非空 entry → 跳过（幂等 no-op）；否则经投影权威把 drafts 写成账本。
 * 返回 { wrote, skipped }。会话补写由 archive reader 产出 drafts；本函数只管写入纪律。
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
  const afterFirst = canonicalJsonStringify(
    (await readLedgerFile(join(dir, `${sanitize(sessionId)}.jsonl`))).entries
  )
  const second = await backfillSessionLedger(dir, sessionId, drafts)
  const afterSecond = canonicalJsonStringify(
    (await readLedgerFile(join(dir, `${sanitize(sessionId)}.jsonl`))).entries
  )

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
    const a = canonicalJsonStringify(
      (await readLedgerFile(join(realDir, `${sanitize(converted.sessionId)}.jsonl`))).entries
    )
    const again = await backfillSessionLedger(realDir, converted.sessionId, converted.drafts)
    const b = canonicalJsonStringify(
      (await readLedgerFile(join(realDir, `${sanitize(converted.sessionId)}.jsonl`))).entries
    )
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
  const gapAgg = aggregateGaps(
    results.filter((r) => Array.isArray(r.gaps)).map((r) => ({ gaps: r.gaps }))
  )
  const cleanCount = driftBuckets.get('none') ?? 0
  const overall =
    cleanCount === results.filter((r) => r.drift !== 'skipped').length && shadowHarness.pass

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

// ── 阶段 D：跨实例重启 + 终态门 + 分页盲区 + 崩溃对账电池（`restart`）──────────────────
//
// 全部真文件驱动（确定性端口 + 默认 fs sidecar，从 locator 推导 `<id>.mirror.json`）。断言 P0-1/P0-2 根因修复：
// 重启零重复追加、mid-run 半成品终态演化不丢工具结果、分页乱序不追加尾部、crash residue/ sidecar 缺失自愈、
// ftruncate 字节级尾行修复。

function ledgerPathOf(dir, sessionId) {
  return join(dir, `${sanitize(sessionId)}.jsonl`)
}

async function readLedgerEntries(dir, sessionId) {
  return (await readLedgerFile(ledgerPathOf(dir, sessionId))).entries
}

/** user 消息（每条投影 1 draft），可标注 isStreaming 由外层 session 决定终态。 */
function uTurn(id, text) {
  return { id, role: 'user', timestamp: 1, blocks: [{ type: 'text', text }] }
}

/** assistant + tool-call；pending=true 时工具无结果（mid-run），否则带 result（终态）。 */
function aToolTurn(id, text, tool, pending) {
  const call = { type: 'tool-call', toolCallId: `${id}-c`, toolName: tool, args: {} }
  if (pending) call.isRunning = true
  else call.result = `${tool} done`
  return { id, role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text }, call] }
}

function aTextTurn(id, text) {
  return { id, role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text }] }
}

function snapOf(messages, isStreaming, runtimeStatus = isStreaming ? 'running' : 'completed') {
  return {
    version: 1,
    session: {
      activeBranchId: 'active',
      isStreaming: !!isStreaming,
      runtime: { status: runtimeStatus },
    },
    timelines: [{ key: 'branch:active', messages }],
  }
}

/** B1：进程 A 镜像 N 条 → 关 → 进程 B 重开同快照再喂 → 零重复追加、entry 数不变（P0-1 核心）。 */
async function restartNoDuplicate(baseDir) {
  const dir = join(baseDir, 'b1-restart')
  mkdirp(dir)
  const sessionId = 's-restart'
  const messages = Array.from({ length: 60 }, (_, i) => uTurn(`m${i}`, `turn ${i}`))

  const a = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await a.mirrorSnapshot(sessionId, snapOf(messages, false))
  await a.flush()
  await a.close()
  const afterA = (await readLedgerEntries(dir, sessionId)).length

  // 进程 B：全新镜像实例、同一 ledger 目录（含 sidecar），重放同一尾窗快照。
  const b = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await b.mirrorSnapshot(sessionId, snapOf(messages, false))
  await b.flush()
  // 再喂第三遍（同实例内去重）+ 追加一条新消息，验证锚点续接。
  await b.mirrorSnapshot(sessionId, snapOf([...messages, uTurn('m60', 'turn 60')], false))
  await b.flush()
  await b.close()
  const afterB = (await readLedgerEntries(dir, sessionId)).length

  const pass = afterA === 60 && afterB === 61
  return {
    name: 'restart-no-duplicate-reappend',
    pass,
    detail: `afterA=${afterA} (want 60) afterB=${afterB} (want 61, +1 new only)`,
  }
}

/** B2：mid-run 半成品（工具无结果、流式）不镜像 → 终态演化后镜像且**工具结果不缺失**（P0-2 核心）。 */
async function restartMidRunEvolution(baseDir) {
  const dir = join(baseDir, 'b2-midrun')
  mkdirp(dir)
  const sessionId = 's-midrun'
  const m = new ChatLedgerMirror(deterministicMirrorDeps(dir))

  // 快照1：流式中，assistant 带 pending 工具调用 → 该 assistant 非终态，不镜像；user m0 镜像。
  await m.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m0', 'ask'), aToolTurn('m1', 'working', 'project:read', true)], true)
  )
  await m.flush()
  const afterMidRun = await readLedgerEntries(dir, sessionId)

  // 快照2：流结束，工具有结果 → m1 终态，镜像 assistant + tool-result 两条 entry。
  await m.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m0', 'ask'), aToolTurn('m1', 'working', 'project:read', false)], false)
  )
  await m.flush()
  await m.close()
  const afterDone = await readLedgerEntries(dir, sessionId)

  const midRunFrozeHalfBaked = afterMidRun.some(
    (e) => e.type === 'message' && e.message?.role === 'assistant'
  )
  const toolResultPresent = afterDone.some(
    (e) =>
      e.type === 'message' &&
      Array.isArray(e.message?.content) &&
      e.message.content.some((p) => p.type === 'tool-result')
  )
  const pass = afterMidRun.length === 1 && !midRunFrozeHalfBaked && toolResultPresent
  return {
    name: 'midrun-terminal-evolution-keeps-tool-result',
    pass,
    detail: `afterMidRun=${afterMidRun.length}(want 1,no assistant frozen=${!midRunFrozeHalfBaked}) toolResultPresent=${toolResultPresent}`,
  }
}

/** B3：分页载入的窗口外旧消息（sidecar 缺失、位于已见消息之前）记盲区、绝不乱序追加尾部（P0-1 派生）。 */
async function restartPagingOutOfOrder(baseDir) {
  const dir = join(baseDir, 'b3-paging')
  mkdirp(dir)
  const sessionId = 's-paging'
  const m = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await m.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m1', 'b'), uTurn('m2', 'c'), uTurn('m3', 'd')], false)
  )
  await m.flush()
  const before = (await readLedgerEntries(dir, sessionId)).length
  const blindBefore = m.telemetrySnapshot().blindSpotSkips

  // 分页翻上去：窗口 [m0(新、旧位), m1(已见), m2(已见)] —— m0 在已见消息之前 → 盲区、不追加。
  await m.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m0', 'a'), uTurn('m1', 'b'), uTurn('m2', 'c')], false)
  )
  await m.flush()
  await m.close()
  const after = (await readLedgerEntries(dir, sessionId)).length
  const blindAfter = m.telemetrySnapshot().blindSpotSkips

  const pass = before === 3 && after === 3 && blindAfter > blindBefore
  return {
    name: 'paging-out-of-order-blind-spot',
    pass,
    detail: `before=${before} after=${after}(want 3, no tail append) blindSpotSkips ${blindBefore}→${blindAfter}`,
  }
}

/** B4：crash residue（账本领先 sidecar：崩溃后多出一条已 fsync 完整行、sidecar 未持久）→ 重开截回、无重复。 */
async function restartCrashResidue(baseDir) {
  const dir = join(baseDir, 'b4-residue')
  mkdirp(dir)
  const sessionId = 's-residue'
  const a = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await a.mirrorSnapshot(sessionId, snapOf([uTurn('m0', 'a'), uTurn('m1', 'b')], false))
  await a.flush()
  await a.close()

  // 模拟崩溃：直接往 .jsonl 追一条完整合法 entry 行（sidecar 仍停在 ledgerEntryCount=2）。
  const residue = {
    type: 'message',
    id: 'residue-entry',
    parentId: null,
    createdAt: 9,
    message: { role: 'user', content: [{ type: 'text', text: 'RESIDUE' }] },
  }
  appendFileSync(ledgerPathOf(dir, sessionId), `${JSON.stringify(residue)}\n`)
  const beforeReopen = (await readLedgerEntries(dir, sessionId)).length // 3（含 residue）

  // 重开：对账应把 residue 截回 sidecar 已确认的 2 条，再喂 m2 干净追加。
  const b = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await b.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m0', 'a'), uTurn('m1', 'b'), uTurn('m2', 'c')], false)
  )
  await b.flush()
  await b.close()
  const entries = await readLedgerEntries(dir, sessionId)
  const hasResidue = entries.some(
    (e) => e.type === 'message' && JSON.stringify(e.message).includes('RESIDUE')
  )
  const pass = beforeReopen === 3 && entries.length === 3 && !hasResidue
  return {
    name: 'crash-residue-truncated-on-reopen',
    pass,
    detail: `beforeReopen=${beforeReopen}(with residue) afterReopen=${entries.length}(want 3, residue removed=${!hasResidue})`,
  }
}

/** B5：sidecar 缺失迁移（存量老账本无 sidecar）→ 截空重镜像，重放同快照零重复。 */
async function restartSidecarLessMigration(baseDir) {
  const dir = join(baseDir, 'b5-migration')
  mkdirp(dir)
  const sessionId = 's-migration'
  const a = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await a.mirrorSnapshot(sessionId, snapOf([uTurn('m0', 'a'), uTurn('m1', 'b')], false))
  await a.flush()
  await a.close()

  // 删掉 sidecar，模拟存量账本（本改动之前写入的，无 sidecar）。
  const sidecarPath = deriveSidecarPath(ledgerPathOf(dir, sessionId))
  if (existsSync(sidecarPath)) rmSync(sidecarPath)

  const b = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await b.mirrorSnapshot(sessionId, snapOf([uTurn('m0', 'a'), uTurn('m1', 'b')], false))
  await b.flush()
  await b.close()
  const entries = await readLedgerEntries(dir, sessionId)

  const pass = entries.length === 2 && existsSync(sidecarPath)
  return {
    name: 'sidecar-less-migration-resets-and-remirrors',
    pass,
    detail: `entries=${entries.length}(want 2, no duplicate) sidecarRebuilt=${existsSync(sidecarPath)}`,
  }
}

/** B6：ftruncate 字节级尾行修复——多字节 UTF-8 + 半截尾行，只缩短、不触已提交前缀字节（P1-3）。 */
async function restartFtruncateByteAccurate(baseDir) {
  const dir = join(baseDir, 'b6-ftruncate')
  mkdirp(dir)
  const store = new SessionStore(deterministicPorts(dir))
  const led = await store.create('utf8')
  for (const t of ['一段中文', 'emoji 🚀🔥', 'ascii-line']) {
    await led.append({
      type: 'message',
      message: { role: 'user', content: [{ type: 'text', text: t }] },
    })
  }
  await led.close()
  const path = join(dir, 'utf8.jsonl')
  const goodBuffer = readFileSync(path) // 修复前的完整前缀字节
  const goodBytesForThree = completeLineByteLength(goodBuffer, 3)

  // 崩溃在 write 中途：追加多字节半截尾行（无换行）。
  appendFileSync(
    path,
    '{"type":"message","message":{"role":"user","content":[{"type":"text","text":"半截 🚀 no-new'
  )

  const reopened = await store.open('utf8')
  const recovered = reopened.getEntries().length
  const warned = reopened.warnings.length > 0
  await reopened.append({
    type: 'message',
    message: { role: 'assistant', content: 'after-repair' },
  })
  await reopened.close()

  const repairedBuffer = readFileSync(path)
  const prefixByteIdentical =
    goodBytesForThree !== null &&
    Buffer.compare(
      repairedBuffer.subarray(0, goodBytesForThree),
      goodBuffer.subarray(0, goodBytesForThree)
    ) === 0
  const finalRead = await readLedgerFile(path)
  const pass =
    recovered === 3 &&
    warned &&
    !finalRead.truncatedTail &&
    finalRead.entries.length === 4 &&
    prefixByteIdentical
  return {
    name: 'ftruncate-byte-accurate-utf8-tail-repair',
    pass,
    detail: `recovered=${recovered}/3 warned=${warned} afterAppend=${finalRead.entries.length}/4 prefixBytesIdentical=${prefixByteIdentical}`,
  }
}

/** B7：直接对 truncateLedgerToEntryCount 的原语断言（截空 / 截到 N / 已对齐 no-op）。 */
async function restartTruncatePrimitive(baseDir) {
  const dir = join(baseDir, 'b7-primitive')
  mkdirp(dir)
  const path = join(dir, 'prim.jsonl')
  const line = (t) =>
    `${JSON.stringify({ type: 'message', id: t, parentId: null, createdAt: 1, message: { role: 'user', content: [{ type: 'text', text: t }] } })}\n`
  writeFileSync(path, line('l0') + line('l1') + line('l2'))
  const truncTo2 = await truncateLedgerToEntryCount(path, 2)
  const after2 = (await readLedgerFile(path)).entries.length
  const noop = await truncateLedgerToEntryCount(path, 2) // 已对齐 → no-op
  const truncTo0 = await truncateLedgerToEntryCount(path, 0)
  const after0 = readFileSync(path).length
  const pass =
    truncTo2 === true && after2 === 2 && noop === false && truncTo0 === true && after0 === 0
  return {
    name: 'truncate-primitive-count-and-empty',
    pass,
    detail: `truncTo2=${truncTo2} after2=${after2} noop=${noop} truncTo0=${truncTo0} bytesAfter0=${after0}`,
  }
}

/** B8：provider 暂停/工具执行期 isStreaming 可为 false，但 runtime.running 下 assistant 仍会演化，不得冻结。 */
async function restartRuntimeStatusTerminalGate(baseDir) {
  const dir = join(baseDir, 'b8-runtime-terminal-gate')
  mkdirp(dir)
  const sessionId = 's-runtime-terminal-gate'
  const mirror = new ChatLedgerMirror(deterministicMirrorDeps(dir))

  await mirror.mirrorSnapshot(
    sessionId,
    snapOf(
      [uTurn('m0', 'ask'), aToolTurn('m1', 'first phase', 'project:read', false)],
      false,
      'running'
    )
  )
  await mirror.flush()
  const duringRun = await readLedgerEntries(dir, sessionId)

  await mirror.mirrorSnapshot(
    sessionId,
    snapOf(
      [uTurn('m0', 'ask'), aToolTurn('m1', 'final phase', 'project:read', false)],
      false,
      'completed'
    )
  )
  await mirror.flush()
  await mirror.close()
  const afterRun = await readLedgerEntries(dir, sessionId)
  const finalTextPresent = JSON.stringify(afterRun).includes('final phase')
  const staleTextPresent = JSON.stringify(afterRun).includes('first phase')
  const pass =
    duringRun.length === 1 && afterRun.length === 3 && finalTextPresent && !staleTextPresent
  return {
    name: 'runtime-status-terminal-gate-keeps-assistant-mutable',
    pass,
    detail: `duringRun=${duringRun.length}(want user-only 1) afterRun=${afterRun.length}(want 3) final=${finalTextPresent} stale=${staleTextPresent}`,
  }
}

/** B9：若已镜像消息仍发生变异，影子账本回卷重投，不能只告警后永久 drift。 */
async function restartFingerprintMutationRewinds(baseDir) {
  const dir = join(baseDir, 'b9-mutation-rewind')
  mkdirp(dir)
  const sessionId = 's-mutation-rewind'
  const mirror = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await mirror.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m0', 'ask'), aTextTurn('m1', 'stale answer')], false)
  )
  await mirror.flush()
  await mirror.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m0', 'ask'), aTextTurn('m1', 'corrected answer')], false)
  )
  await mirror.flush()
  const mutationCount = mirror.telemetrySnapshot().fingerprintMutations
  await mirror.close()

  const reopened = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  await reopened.mirrorSnapshot(
    sessionId,
    snapOf([uTurn('m0', 'ask'), aTextTurn('m1', 'corrected answer')], false)
  )
  await reopened.flush()
  await reopened.close()
  const entries = await readLedgerEntries(dir, sessionId)
  const serialized = JSON.stringify(entries)
  const pass =
    entries.length === 2 &&
    mutationCount === 1 &&
    serialized.includes('corrected answer') &&
    !serialized.includes('stale answer')
  return {
    name: 'fingerprint-mutation-rewinds-and-remirrors',
    pass,
    detail: `entries=${entries.length}(want 2) mutations=${mutationCount}(want 1) corrected=${serialized.includes('corrected answer')} stale=${serialized.includes('stale answer')}`,
  }
}

/** B10：读路径只承认当前 sidecar 协议；旧终态语义的影子账本按 no-ledger 处理，不制造启动 drift。 */
async function restartReadSourceRejectsLegacySidecar(baseDir) {
  const dir = join(baseDir, 'b10-read-source-validity')
  mkdirp(dir)
  const sessionId = 's-read-source-validity'
  const deps = deterministicMirrorDeps(dir)
  const mirror = new ChatLedgerMirror(deps)
  await mirror.mirrorSnapshot(sessionId, snapOf([uTurn('m0', 'current')], false))
  await mirror.flush()
  await mirror.close()

  const source = createSessionLedgerReadSource(deps.locator, deps.sidecarStore)
  const current = await source.read(sessionId)
  const sidecarPath = deriveSidecarPath(ledgerPathOf(dir, sessionId))
  const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8'))
  writeFileSync(sidecarPath, JSON.stringify({ ...sidecar, version: 1 }))
  const legacy = await source.read(sessionId)

  const pass = current.present === true && current.entries.length === 1 && legacy.present === false
  return {
    name: 'read-source-rejects-legacy-sidecar',
    pass,
    detail: `currentPresent=${current.present} currentEntries=${current.entries.length} legacyPresent=${legacy.present}`,
  }
}

/** 删除关闭排空先前写入并拒收迟到观察；普通关闭仍允许下一次镜像重开。 */
async function restartDeletedSessionStaysClosed(baseDir) {
  const dir = join(baseDir, 'b11-delete-close')
  mkdirp(dir)
  const mirror = new ChatLedgerMirror(deterministicMirrorDeps(dir))
  const snapshot = snapOf([uTurn('m0', 'saved before deletion')], false)
  const pending = mirror.mirrorSnapshot('deleted', snapshot)
  const closing = mirror.closeSession('deleted', { deleted: true })
  await mirror.mirrorSnapshot('deleted', snapOf([uTurn('late', 'late observation')], false))
  await Promise.all([pending, closing])
  rmSync(dir, { recursive: true, force: true })
  await mirror.mirrorSnapshot('deleted', snapshot)
  await mirror.flush()
  const deletedStayedClosed = !existsSync(dir)
  await mirror.mirrorSnapshot('live', snapshot)
  await mirror.closeSession('live')
  await mirror.mirrorSnapshot('live', snapOf([uTurn('m0', 'saved before deletion'), uTurn('m1', 'new observation')], false))
  await mirror.close()
  const live = await readLedgerEntries(dir, 'live')
  return {
    name: 'delete-close-rejects-late-observation',
    pass: deletedStayedClosed && live.length === 2,
    detail: `deletedStayedClosed=${deletedStayedClosed} liveEntries=${live.length}(want 2)`,
  }
}

async function runRestart() {
  mkdirp(SCRATCH_ROOT)
  const root = join(SCRATCH_ROOT, 'restart')
  mkdirp(root)

  const batteries = [
    await restartNoDuplicate(root),
    await restartMidRunEvolution(root),
    await restartPagingOutOfOrder(root),
    await restartCrashResidue(root),
    await restartSidecarLessMigration(root),
    await restartFtruncateByteAccurate(root),
    await restartTruncatePrimitive(root),
    await restartRuntimeStatusTerminalGate(root),
    await restartFingerprintMutationRewinds(root),
    await restartReadSourceRejectsLegacySidecar(root),
    await restartDeletedSessionStaysClosed(root),
  ]
  const overall = batteries.every((b) => b.pass)

  const report = { runId: RUN_ID, mode: 'restart', batteries, overall: overall ? 'PASS' : 'FAIL' }
  writeFileSync(join(SCRATCH_ROOT, 'restart-report.json'), JSON.stringify(report, null, 2))

  const line = (s) => process.stdout.write(`${s}\n`)
  line('')
  line('══ 跨实例重启 + 终态门 + 崩溃对账电池（阶段 D）══')
  line(`run: ${RUN_ID}`)
  line(`scratch: ${SCRATCH_ROOT}`)
  line('')
  for (const b of batteries) line(`  ${b.pass ? '✓' : '✗'} ${b.name} — ${b.detail}`)
  line('')
  line(`报告: ${join(SCRATCH_ROOT, 'restart-report.json')}`)
  line(`总判定: ${report.overall}`)
  line('')
  return overall
}

/** 解析子命令：`reconcile [n]` / `readpath` / `restart` / `verify [n]` / `[n]`（默认 verify）。 */
function parseInvocation(argv) {
  const [first, second] = argv
  if (first === 'readpath') return { mode: 'readpath', maxSessions: Infinity }
  if (first === 'restart') return { mode: 'restart', maxSessions: Infinity }
  if (first === 'reconcile' || first === 'verify')
    return { mode: first, maxSessions: Number(second ?? Infinity) }
  return { mode: 'verify', maxSessions: Number(first ?? Infinity) }
}

async function main() {
  const { mode, maxSessions } = parseInvocation(process.argv.slice(2))
  let overall
  if (mode === 'readpath') overall = await runReadPath()
  else if (mode === 'restart') overall = await runRestart()
  else if (mode === 'reconcile') overall = await runReconcile(maxSessions)
  else overall = await runVerify(maxSessions)
  process.exit(overall ? 0 : 1)
}

await main()
