// 用途：SessionStore 树形账本引擎的**存储级验证 harness**（WS2 阶段 A 核心验收）。
//       从开发数据根 .data/ 拷贝真实会话到 scratch，逐会话「转换→写账本→重读→buildContextEntries→逐字节
//       对比」，外加 append 幂等重放 / branch 完整性 / 压缩边界替换 / 尾行损坏截断恢复四项属性电池，
//       产出 N 会话通过/失败明细 + 形状缺口清单报告。纯验证、零生产接线。
//
// 运行：bun tools/session-ledger-lab/run.mjs [maxSessions]
import { appendFileSync,cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

async function main() {
  const maxSessions = Number(process.argv[2] ?? Infinity)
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

  process.exit(overall ? 0 : 1)
}

await main()
