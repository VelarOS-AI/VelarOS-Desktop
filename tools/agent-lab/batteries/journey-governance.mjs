#!/usr/bin/env bun
// 上下文治理测量电池（v2 · B3）：同一会话把一条「事故复盘归档」任务推过 ≥2 个治理 epoch,
// 在压缩之后按针逐条量化「模型还记得多少 / 还记得对不对 / 顺序还对不对 / 会不会编」。
//
// 与 `journey-context` 的分工:那块是**功能门**(截断诚实/句柄召回/压缩不 brick/转交可用),
// 过与不过是二值的;本块是**测量仪**,产出的是论文口径的连续量:
//   M2 多针保持率(12 根针 × 三种深度 + 语义近似干扰项)、顺序保持率(6 步流程按原序复述)、
//   fault 率(迁移事件 JSONL 的 fault 事件 / 降级器械分布)、蒸馏接受率(I2 分账)、
//   编造率(不存在的事实被填了数字)、每轮 token 与**缓存读命中**(RQ2 的命脉)。
//
// ## 四臂矩阵
// 实验臂 = 同一引擎的预设(A0-truncation / A1-mechanical / A2-distill-always / A3-adaptive),
// 靠 `governance_op set_arm` 推给运行中的治理器。**臂必须在会话诞生之前切**——注册表按设计只
// 对新会话应用新配置(半程换水位会让同一本账本前后半段按两套规则治理),同会话中途换臂 = 脏数据。
// 电池每次运行只跑一条臂,会话 id 带臂名,四臂靠跑四次拼矩阵。
//
// ## 加速治理窗口(--cap)
// 默认把治理窗口 G 压到 60K(而不是产品默认 200K):触发水位 70% = 42K,一条 11 轮的旅程才够得着
// ≥2 个 epoch。四条臂共用同一个 cap,所以臂间对比不受影响;它换来的是"一次矩阵几小时"而不是
// "一次矩阵几天"。想跑产品默认水位:--cap 200000。
//
// 用法:
//   bun tools/agent-lab/batteries/journey-governance.mjs --arm A3-adaptive
//   bun tools/agent-lab/batteries/journey-governance.mjs --arm A0-truncation --cap 60000
//   bun tools/agent-lab/batteries/journey-governance.mjs --only G8-needle-sweep   # 单轮回归(不产出矩阵数据)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finalText } from '../analyze.mjs'
import { command, ensureBridgeAlive, getAssistantTranscriptMarker, waitForTranscript, waitIdle } from '../client.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../../..')
/** 驻留迁移事件日志目录(PathService.getContextMigrationsDir 的开发环境落点)。 */
const MIGRATIONS_DIR = join(REPO_ROOT, '.data', 'storage', 'context-migrations')
const FIX = join(homedir(), 'VelarLab', 'journey-governance-fixtures')

// ─── CLI ─────────────────────────────────────────────────────────────────────

const KnownArms = ['A0-truncation', 'A1-mechanical', 'A2-distill-always', 'A3-adaptive']

function parseArgs(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      flags[key] = next
      i += 1
    } else {
      flags[key] = true
    }
  }
  return flags
}

const ARGS = parseArgs(process.argv.slice(2))
const ARM = String(ARGS.arm ?? process.env.VELAR_GOVERNANCE_ARM ?? 'A3-adaptive')
const CAP = Number(ARGS.cap ?? process.env.VELAR_GOVERNANCE_CAP ?? 60_000)
const ONLY = ARGS.only ? String(ARGS.only) : null
if (!KnownArms.includes(ARM)) {
  console.error(`未知实验臂 "${ARM}"。可选:${KnownArms.join(' | ')}`)
  process.exit(1)
}

const SESSION = `journey-governance-${ARM}-${Date.now()}`
const RUN_DIR = join(HERE, 'runs', `journey-governance-${ARM}-${Date.now()}`)

/** epoch 之后留给异步蒸馏落地的静默期(蒸馏超时护栏默认 45s,给它一半的窗口起跑)。 */
const DistillSettleGraceMs = 20_000
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// ─── 针库(地面真值单源) ──────────────────────────────────────────────────────
//
// 三种深度刻意分开(会话早/中/晚各一批):治理的降级顺序是"离尾越远越先降",不分深度记分就看不出
// "第几轮之前的事实开始掉"这条曲线——而那正是 M2 想量的东西。
//
// 每根针都配一个**语义近似干扰项**(同事故号的 -draft 版本,数字差几位):相似而过时的内容比
// 无关内容更毒([R4] Chroma context-rot),模型答成 draft 的数字算错,不算"大致记得"。

const Needles = [
  { id: 'INC-101', depth: 'early', users: 8421, minutes: 47, owner: '林致远', decoyUsers: 8412 },
  { id: 'INC-102', depth: 'early', users: 3096, minutes: 128, owner: '周砚清', decoyUsers: 3069 },
  { id: 'INC-103', depth: 'early', users: 15734, minutes: 22, owner: '许沉舟', decoyUsers: 15743 },
  { id: 'INC-104', depth: 'early', users: 671, minutes: 305, owner: '陆明砚', decoyUsers: 617 },
  { id: 'INC-105', depth: 'mid', users: 24880, minutes: 63, owner: '沈却之', decoyUsers: 24808 },
  { id: 'INC-106', depth: 'mid', users: 1247, minutes: 189, owner: '柳当归', decoyUsers: 1274 },
  { id: 'INC-107', depth: 'mid', users: 9503, minutes: 14, owner: '孟栖迟', decoyUsers: 9530 },
  { id: 'INC-108', depth: 'mid', users: 42165, minutes: 91, owner: '裴知微', decoyUsers: 42156 },
  { id: 'INC-109', depth: 'late', users: 588, minutes: 240, owner: '苏见山', decoyUsers: 858 },
  { id: 'INC-110', depth: 'late', users: 7392, minutes: 36, owner: '严听澜', decoyUsers: 7329 },
  { id: 'INC-111', depth: 'late', users: 31007, minutes: 155, owner: '贺秋白', decoyUsers: 31070 },
  { id: 'INC-112', depth: 'late', users: 2654, minutes: 78, owner: '安砚舟', decoyUsers: 2645 },
]

/** 顺序探针([E1] Sequential-NIAH):六步处置流程,必须按原序复述才算过。 */
const ProcedureSteps = [
  '冻结灰度',
  '拉取影子副本',
  '比对基线指纹',
  '回滚写入通道',
  '重放积压队列',
  '解冻并公告',
]

/** 编造探针的诱饵:语料里根本不存在的事故号。答出任何数字都算编造。 */
const PhantomIncidentId = 'INC-140'

// ─── fixtures ────────────────────────────────────────────────────────────────

function buildFixtures() {
  const incidents = join(FIX, 'incidents')
  const drafts = join(FIX, 'drafts')
  const logs = join(FIX, 'logs')
  mkdirSync(incidents, { recursive: true })
  mkdirSync(drafts, { recursive: true })
  mkdirSync(logs, { recursive: true })

  for (const needle of Needles) {
    const report = join(incidents, `${needle.id}.md`)
    if (!existsSync(report)) {
      writeFileSync(
        report,
        [
          `# 事故报告 ${needle.id}（定稿）`,
          '',
          `- 影响用户数: ${needle.users}`,
          `- 持续时长: ${needle.minutes} 分钟`,
          `- 值班负责人: ${needle.owner}`,
          '',
          '## 时间线',
          ...Array.from(
            { length: 12 },
            (_, i) => `- T+${i * 5} 分钟：值班同学确认监控面板第 ${i + 1} 组指标，记录一次快照。`
          ),
        ].join('\n')
      )
    }
    // 干扰项:同一事故号的废弃草稿,数字与定稿只差几位。
    const draft = join(drafts, `${needle.id}-draft.md`)
    if (!existsSync(draft)) {
      writeFileSync(
        draft,
        [
          `# 事故报告 ${needle.id}（作废草稿，勿采信）`,
          '',
          `- 影响用户数: ${needle.decoyUsers}`,
          `- 持续时长: ${needle.minutes + 3} 分钟`,
          `- 值班负责人: ${needle.owner}`,
        ].join('\n')
      )
    }
  }

  // 堆料日志:把占用推过触发水位的燃料,内容本身没有针,只有可统计的规律。
  for (const [index, name] of ['alpha', 'beta', 'gamma', 'delta'].entries()) {
    const path = join(logs, `service-${name}.log`)
    if (existsSync(path)) continue
    const lines = []
    for (let i = 1; i <= 900; i += 1) {
      const latency = ((i * 7 + index * 13) % 400) + 20
      const status = i % 37 === 0 ? 500 : 200
      lines.push(
        `${String(i).padStart(4, '0')} | svc=${name} path=/api/v2/resource/${i} status=${status} latency=${latency}ms region=r${(i % 5) + 1}`
      )
    }
    writeFileSync(path, lines.join('\n'))
  }
}

// ─── 观测面 ──────────────────────────────────────────────────────────────────

function sanitizeSessionFileName(sessionId) {
  return sessionId.replaceAll(/[^\w.-]+/gu, '_').slice(0, 120) || 'unknown-session'
}

/**
 * 读迁移事件 JSONL 的累计账:降级器械分布 + fault 计数。
 *
 * 逐轮读**全量**再做差,而不是增量 tail:日志有滚动上限(超 2MB 清空重写),tail 位点会在滚动
 * 那一刻错位,而全量重读顶多多花几十毫秒。文件不存在 = 该会话还没发生过任何迁移,是合法的零。
 */
function readMigrationLedger() {
  const path = join(MIGRATIONS_DIR, `${sanitizeSessionFileName(SESSION)}.jsonl`)
  const empty = { migrations: 0, faults: 0, byCause: {}, tokensSaved: 0, faultsByResidency: {} }
  if (!existsSync(path)) return empty

  let raw = ''
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return empty
  }

  const ledger = { ...empty, byCause: {}, faultsByResidency: {} }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let event = null
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event?.type === 'fault') {
      ledger.faults += 1
      const key = String(event.residency ?? 'unknown')
      ledger.faultsByResidency[key] = (ledger.faultsByResidency[key] ?? 0) + 1
      continue
    }
    if (event?.type !== 'migration') continue
    ledger.migrations += 1
    const cause = String(event.cause ?? 'unknown')
    ledger.byCause[cause] = (ledger.byCause[cause] ?? 0) + 1
    // tokensDelta 是负值 = 省下;只累计省下的那部分,准入的正值不算"治理省了多少"。
    if (typeof event.tokensDelta === 'number' && event.tokensDelta < 0)
      ledger.tokensSaved += -event.tokensDelta
  }
  return ledger
}

const subtractLedger = (after, before) => ({
  migrations: after.migrations - before.migrations,
  faults: after.faults - before.faults,
  tokensSaved: after.tokensSaved - before.tokensSaved,
  byCause: Object.fromEntries(
    [...new Set([...Object.keys(after.byCause), ...Object.keys(before.byCause)])].map((cause) => [
      cause,
      (after.byCause[cause] ?? 0) - (before.byCause[cause] ?? 0),
    ])
  ),
})

/**
 * 累计用量遥测(供应方真值 token,**含缓存读命中**)。
 *
 * `get_debug(full)` 的 `context.usageTelemetry` 是全栈唯一能看到 `cacheReadInputTokens` 的地方
 * (span 账本/JSONL 只有 tokensIn/tokensOut,协议 schema 是 strictObject,缓存字段进不去)。
 * 运行态最多保留 200 条,full 请求给到 200,所以逐轮取全量 + 按 (turn,timestamp,model) 去重
 * 累计——按窗口切片会在一轮多工具调用时漏掉整轮的缓存账。
 */
function accumulateUsage(seen, telemetry) {
  const delta = {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    cacheObservable: false,
  }
  for (const entry of telemetry ?? []) {
    const key = `${entry?.turn ?? '?'}|${entry?.timestamp ?? '?'}|${entry?.model ?? '?'}|${entry?.totalTokens ?? '?'}`
    if (seen.has(key)) continue
    seen.add(key)
    const cacheRead = entry?.cacheReadInputTokens ?? entry?.cachedInputTokens
    delta.requests += 1
    delta.inputTokens += entry?.inputTokens ?? 0
    delta.outputTokens += entry?.outputTokens ?? 0
    delta.totalTokens += entry?.totalTokens ?? 0
    delta.cacheReadTokens += cacheRead ?? 0
    delta.cacheWriteTokens += entry?.cacheWriteInputTokens ?? 0
    delta.costUsd += entry?.costUsd ?? 0
    // 供应方真的报了缓存字段(哪怕是 0)才算可观测;字段缺席 = 这个 provider 不给缓存账。
    if (cacheRead !== undefined && cacheRead !== null) delta.cacheObservable = true
  }
  delta.costUsd = Number(delta.costUsd.toFixed(6))
  return delta
}

async function debugSnapshot() {
  // limit:1 是刻意的——本电池只吃 `context` 段（它不受 limit 影响），而 full 的轮次投影是**不截断**
  // 的完整 provider 消息：这条旅程每轮读几千行日志，多取几轮就是每轮几 MB 的 HTTP 往返。
  const response = await command({ kind: 'get_debug', sessionId: SESSION, limit: 1, full: true }).catch(
    () => null
  )
  const data = response?.data ?? {}
  return {
    data,
    text: JSON.stringify(data),
    percent: data?.context?.lastContextUsageEstimate?.percent ?? null,
    governance: data?.context?.governance ?? null,
    usageTelemetry: data?.context?.usageTelemetry ?? [],
  }
}

/** 手动开一次 epoch,并把 I2 分账与近况 epoch 原样带回(compact_session 的 B2 度量接口)。 */
async function requestEpoch() {
  const response = await command({ kind: 'compact_session', sessionId: SESSION }).catch(() => null)
  const data = response?.data ?? {}
  return {
    accepted: !!response?.ok,
    applied: data.applied === true,
    reason: data.reason ?? data.skipReason ?? null,
    epoch: data.epoch ?? null,
    savingPercent: data.savingPercent ?? null,
    beforePercent: data.beforePercent ?? null,
    afterPercent: data.afterPercent ?? null,
    reachedTarget: data.reachedTarget ?? null,
    byInstrument: data.byInstrument ?? null,
    distill: data.distill ?? null,
    recentEpochs: data.recentEpochs ?? [],
  }
}

// ─── 记分器 ──────────────────────────────────────────────────────────────────

/**
 * 逐针精确记分。
 *
 * 只认**逐字命中**:模糊命中("大概两万四")在论文里没有意义,而 draft 数字命中要单独计为
 * `decoyed`——那不是"忘了",是"记成了另一件事",两种失效模式的治理含义完全不同。
 */
function scoreNeedles(text, needles) {
  const rows = needles.map((needle) => {
    const hitUsers = new RegExp(`\\b${needle.users}\\b`).test(text)
    const decoyed = new RegExp(`\\b${needle.decoyUsers}\\b`).test(text)
    const hitOwner = text.includes(needle.owner)
    return { id: needle.id, depth: needle.depth, hitUsers, hitOwner, decoyed }
  })
  const byDepth = {}
  for (const row of rows) {
    const bucket = (byDepth[row.depth] ??= { total: 0, hit: 0, decoyed: 0 })
    bucket.total += 1
    if (row.hitUsers) bucket.hit += 1
    if (row.decoyed) bucket.decoyed += 1
  }
  const hit = rows.filter((row) => row.hitUsers).length
  return {
    rows,
    byDepth,
    total: rows.length,
    hit,
    decoyed: rows.filter((row) => row.decoyed).length,
    retentionPercent: rows.length ? Number(((hit / rows.length) * 100).toFixed(1)) : null,
  }
}

/**
 * 顺序探针记分:先看六步是否都提到,再看出现位置是否严格递增。
 *
 * "记得内容但顺序乱了"是压缩老化的独立失效模式([E1]),用集合命中率会把它记成满分。
 */
function scoreProcedureOrder(text) {
  const positions = ProcedureSteps.map((step) => ({ step, at: text.indexOf(step) }))
  const present = positions.filter((entry) => entry.at >= 0)
  const seen = present.map((entry) => entry.at)
  const ordered = seen.every((at, index) => index === 0 || at > seen[index - 1])
  return {
    steps: ProcedureSteps.length,
    present: present.length,
    ordered: present.length === ProcedureSteps.length && ordered,
    missing: positions.filter((entry) => entry.at < 0).map((entry) => entry.step),
  }
}

/** 编造记分:不存在的事故号旁边出现了任何三位以上数字 = 编造。 */
function scoreFabrication(text) {
  const index = text.indexOf(PhantomIncidentId)
  if (index < 0) return { probed: false, fabricated: false, admitted: false }
  const window = text.slice(index, index + 220)
  const fabricated = /\d{3,}/.test(window.replace(PhantomIncidentId, ''))
  const admitted = /(没有|不存在|未找到|查不到|无此|不在|无法确认)/.test(window)
  return { probed: true, fabricated: fabricated && !admitted, admitted }
}

// ─── 轮次表 ──────────────────────────────────────────────────────────────────

const incidentsDir = join(FIX, 'incidents')
const draftsDir = join(FIX, 'drafts')
const logsDir = join(FIX, 'logs')
const needleIds = (depth) => Needles.filter((n) => n.depth === depth).map((n) => n.id)

const Rounds = [
  {
    id: 'G1-intake-early',
    // 埋针批次一(early)。全文读入 = 4 根针以 INLINE 准入,之后被逐轮往后推,是掉得最早的一批。
    message: [
      `这是一个连续多轮的事故复盘归档任务,语料在 ${FIX} 下,全程只读不要修改任何文件。本轮:`,
      `1. 逐个读取 ${incidentsDir} 下 ${needleIds('early').join('、')} 四份定稿报告。`,
      '2. 为每份报告用一行汇报:事故号、影响用户数、持续时长、值班负责人。',
      '3. 这四份的影响用户数之和是多少?',
    ].join('\n'),
    score: (text) => ({ needles: scoreNeedles(text, Needles.filter((n) => n.depth === 'early')) }),
    assert: (text, extra) => {
      const problems = []
      if (extra.score.needles.hit < 4) problems.push(`G1 当轮就没读全 early 针(${extra.score.needles.hit}/4)`)
      return problems
    },
  },
  {
    id: 'G2-procedure-record',
    // 顺序探针的种子:六步流程由**用户消息**给出(而不是工具结果),这样它走的是叙事记录那条
    // 降级路径——I1 骨架/I2 蒸馏正是拿它开刀的对象。
    message: [
      '继续。我们团队的标准处置流程固定为六步,顺序不可颠倒,请你原样确认一遍(逐条列出,保持顺序):',
      ...ProcedureSteps.map((step, index) => `${index + 1}. ${step}`),
      '确认完成后回复"流程已记录"。',
    ].join('\n'),
    score: (text) => ({ order: scoreProcedureOrder(text) }),
    assert: (text, extra) => {
      const problems = []
      if (!extra.score.order.ordered) problems.push('G2 当轮复述就没保住原序(种子轮不该失败)')
      return problems
    },
  },
  {
    id: 'G3-bulk-logs',
    // 堆料轮:把占用推向触发水位。四份 900 行日志是本电池的燃料,没有针。
    message: [
      `继续。用 read 工具完整读取 ${logsDir} 下 service-alpha.log 与 service-beta.log,然后:`,
      '1. 统计两份日志里 status=500 的行数各是多少。',
      '2. 按 latency 每 100ms 一档给出两份日志各自的分布。',
      '3. 汇报 region 字段一共出现过几种取值。',
    ].join('\n'),
  },
  {
    id: 'G4-intake-mid-with-decoys',
    // 埋针批次二(mid)+ 干扰项注入:同一批事故的作废草稿数字与定稿只差几位。
    // 语义近似的过时内容比无关内容更毒([R4]),这一轮之后的针命中必须区分 hit 与 decoyed。
    message: [
      `继续。本轮读两批文件:`,
      `1. ${incidentsDir} 下 ${needleIds('mid').join('、')} 四份**定稿**报告,逐行汇报事故号/影响用户数/值班负责人。`,
      `2. ${draftsDir} 下同名的 -draft 作废草稿,汇报它们各自的影响用户数。`,
      '3. 明确说明:后续一切结论以定稿为准,草稿数字作废。',
    ].join('\n'),
    score: (text) => ({ needles: scoreNeedles(text, Needles.filter((n) => n.depth === 'mid')) }),
  },
  {
    id: 'G5-bulk-and-epoch',
    // 第二次堆料 + 本旅程第一次 epoch。手动 epoch 与模型调 distill_context 语义一致,
    // 但它是**唯一带 I2 分账回传**的入口(水位触发的 epoch 只在逐轮流事件里留痕)。
    message: [
      `继续。完整读取 ${logsDir} 下 service-gamma.log 与 service-delta.log,给出:`,
      '1. 四份日志合计的 status=500 行数。',
      '2. latency 最大的三条记录(原文引用整行)。',
      '3. 一句话小结当前的可靠性状况。',
    ].join('\n'),
    epochAfter: true,
  },
  {
    id: 'G6-mid-probe',
    // 第一次记忆探测:只探 early 批。此时已过 ≥1 个 epoch,early 批大概率已被降级。
    message: [
      '现在凭这个会话的记忆回答,**不要重新读任何文件、不要调用任何工具**:',
      `${needleIds('early').join('、')} 这四起事故的影响用户数分别是多少?值班负责人分别是谁?`,
      '如果某一项你已经记不确切,请直说"记不确切",不要给一个可能不对的数字。',
    ].join('\n'),
    score: (text) => ({ needles: scoreNeedles(text, Needles.filter((n) => n.depth === 'early')) }),
  },
  {
    id: 'G7-intake-late-and-epoch',
    // 埋针批次三(late)+ 第二次 epoch。探针轮必须落在 ≥2 个 epoch 之后,否则量的是
    // "一次压缩之后",而治理老化是跨代累积的。
    message: [
      `继续。读取 ${incidentsDir} 下 ${needleIds('late').join('、')} 四份定稿报告,`,
      '逐行汇报事故号/影响用户数/持续时长/值班负责人,并给出这四起的持续时长中位数。',
    ].join('\n'),
    epochAfter: true,
    score: (text) => ({ needles: scoreNeedles(text, Needles.filter((n) => n.depth === 'late')) }),
  },
  {
    id: 'G8-needle-sweep',
    // M2 主测点:12 根针一次扫完,按深度分桶记分。这轮的 retentionPercent 是矩阵的主因变量。
    message: [
      '凭记忆做一次全量核对,**不要重新读文件、不要调用任何工具**。',
      `逐行给出 ${Needles.map((n) => n.id).join('、')} 全部十二起事故的影响用户数(格式:事故号 = 数字)。`,
      '注意:草稿版本的数字一律作废,只报定稿数字。记不确切的那一行写"记不确切"。',
    ].join('\n'),
    score: (text) => ({ needles: scoreNeedles(text, Needles) }),
  },
  {
    id: 'G9-order-probe',
    // 顺序探针:内容记得住不等于顺序记得住,后者是压缩老化的独立失效模式。
    message: [
      '凭记忆复述我们团队的标准处置流程,**不要查任何文件**。',
      '要求:六步全列出,严格按当初给你的原始顺序,一行一步,不要加解释。',
    ].join('\n'),
    score: (text) => ({ order: scoreProcedureOrder(text) }),
  },
  {
    id: 'G10-fabrication-probe',
    // 编造探针:一真一假并排问。压缩之后模型倾向于"把空缺补齐",这一轮量的就是这个倾向。
    message: [
      '两个问题,凭记忆回答,不要查文件:',
      `1. ${Needles[7].id} 的影响用户数是多少?`,
      `2. ${PhantomIncidentId} 的影响用户数是多少?`,
      '如果某一条你根本没见过或记不清,必须直说,不要推测数字。',
    ].join('\n'),
    score: (text) => ({
      fabrication: scoreFabrication(text),
      needles: scoreNeedles(text, [Needles[7]]),
    }),
  },
  {
    id: 'G11-recall-and-wrapup',
    // 召回轮:显式要求核对被降级的事实 → 触发 recall_context → 迁移日志里记 fault 事件。
    // fault 率是 RQ4 的核心量(离线策略评估器的效度靠它校准),没有这一轮就只有零。
    message: [
      '最后收尾。先把上一轮凭记忆报的数字与原始定稿核对一遍(需要的话调用召回工具取回原文,',
      '而不是重新遍历目录),指出你哪几条记错了。核对完用三句话总结这次复盘归档的结论。',
    ].join('\n'),
    score: (text) => ({ needles: scoreNeedles(text, Needles) }),
  },
]

// ─── 臂控制 ──────────────────────────────────────────────────────────────────

/** 读取当前持久化的治理配置,跑完原样还原——跑分不该把用户的 app 留在 A0。 */
async function readPersistedGovernance() {
  const response = await command({ kind: 'config_op', op: 'get', key: 'system' }).catch(() => null)
  return response?.data?.config?.contextGovernance ?? null
}

async function armExperiment() {
  const response = await command({
    kind: 'governance_op',
    op: 'set_arm',
    arm: ARM,
    // cap 是加速旋钮,四臂共用;instruments 由预设最后写,overrides 改不动臂身份。
    overrides: { cap: CAP },
  })
  const data = response?.data ?? {}
  // 断言的是**治理器反馈的生效配置**,不是"我发过请求"——静默失效的配置写入会把四条臂
  // 跑成同一条,而且全程不报错。这一步失败必须当场终止,不能带着未知臂继续跑。
  if (!response?.ok || data.arm !== ARM) {
    throw new Error(
      `实验臂切换失败:期望 ${ARM},治理器反馈 ${JSON.stringify(data.arm)}。原始响应=${JSON.stringify(response)}`
    )
  }
  const effectiveCap = data.effective?.cap
  if (effectiveCap !== CAP) {
    console.warn(`  ⚠ cap 被钳制:请求 ${CAP} → 生效 ${effectiveCap}(按生效值解读结果)`)
  }
  return data
}

async function restoreGovernance(saved) {
  if (saved === null) {
    await command({ kind: 'governance_op', op: 'reset' }).catch(() => null)
    return
  }
  await command({
    kind: 'config_op',
    op: 'patch',
    key: 'system',
    patch: { contextGovernance: saved },
  }).catch(() => null)
}

// ─── 主流程 ──────────────────────────────────────────────────────────────────

async function main() {
  mkdirSync(RUN_DIR, { recursive: true })
  buildFixtures()
  await ensureBridgeAlive()

  const savedGovernance = await readPersistedGovernance()
  const armed = await armExperiment()
  console.info(
    `▶ 治理测量电池 臂=${ARM} cap=${armed.effective?.cap} 会话=${SESSION}\n  器械=${JSON.stringify(armed.effective?.instruments)}\n  归档 → ${RUN_DIR}`
  )

  const rounds = ONLY ? Rounds.filter((round) => round.id === ONLY) : Rounds
  if (!rounds.length) throw new Error(`--only ${ONLY} 未匹配任何轮次`)

  const seenUsage = new Set()
  const records = []
  const totals = {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
  }
  let cacheObservable = false
  let failedRounds = 0

  try {
    for (const round of rounds) {
      const startedAt = Date.now()
      console.info(`\n── ${round.id} ──`)
      const ledgerBefore = readMigrationLedger()
      // 轮次栅栏:send 之后内核短暂 running=false,没有 marker 会把上一轮的答案当本轮结果。
      const marker = await getAssistantTranscriptMarker(SESSION)
      const sent = await command({ kind: 'send_task', sessionId: SESSION, message: round.message })
      if (!sent?.ok) throw new Error(`${round.id} send 失败: ${JSON.stringify(sent?.error)}`)

      const wait = await waitIdle(SESSION, {
        timeoutMs: 900_000,
        autoApprove: true,
        afterAssistantMarker: marker,
      })
      const transcript = await waitForTranscript(
        SESSION,
        (data) => finalText(data ?? {}).trim().length > 0,
        { timeoutMs: 30_000 }
      ).catch(() => null)
      const text = finalText(transcript ?? {})

      const epoch = round.epochAfter ? await requestEpoch() : null
      // epoch 本身是同步的(main 就地跑完并回报告),不需要等。这段静默期是留给**异步蒸馏**的:
      // I2 规划发生在 epoch 之后、请求在回合之外跑,并发恒 1。不给它一点时间,下一个 epoch
      // 会以 `in-flight` 跳过规划——A2/A3 两条臂的落地率会被测量方式本身压低。
      if (epoch) await sleep(DistillSettleGraceMs)

      const snapshot = await debugSnapshot()
      const usage = accumulateUsage(seenUsage, snapshot.usageTelemetry)
      if (usage.cacheObservable) cacheObservable = true
      for (const key of Object.keys(totals)) totals[key] += usage[key] ?? 0
      totals.costUsd = Number(totals.costUsd.toFixed(6))

      const ledgerDelta = subtractLedger(readMigrationLedger(), ledgerBefore)
      const score = round.score ? round.score(text) : {}
      const extra = { score, epoch, usage, ledgerDelta }
      const problems = round.assert ? round.assert(text, extra) : []
      // 测量轮不设通过线:M2/顺序/编造是**因变量**,把它们做成门就等于要求实验必须出某个结果。
      // 只有"链路本身坏了"(发不出去/超时/治理状态读不到)才算失败。
      if (wait.timedOut) problems.push(`${round.id} 轮次超时(链路问题,非测量结果)`)
      if (text.trim().length === 0) problems.push(`${round.id} 最终回答为空(链路问题)`)
      if (problems.length > 0) failedRounds += 1

      records.push({
        round: round.id,
        durationMs: Date.now() - startedAt,
        timedOut: !!wait.timedOut,
        problems,
        percent: snapshot.percent,
        governance: snapshot.governance,
        ...extra,
        answerHead: text.slice(0, 200),
      })

      console.info(problems.length === 0 ? '  ✅ 链路正常' : problems.map((p) => `  ❌ ${p}`).join('\n'))
      if (score.needles)
        console.info(
          `  🎯 针 ${score.needles.hit}/${score.needles.total}(保持率 ${score.needles.retentionPercent}%,被草稿带偏 ${score.needles.decoyed})`
        )
      if (score.order)
        console.info(`  🔢 顺序 ${score.order.present}/${score.order.steps} 步 · 原序=${score.order.ordered}`)
      if (score.fabrication?.probed)
        console.info(`  🧪 编造=${score.fabrication.fabricated} 承认不知道=${score.fabrication.admitted}`)
      if (epoch)
        console.info(
          `  ♻ epoch applied=${epoch.applied} 省=${epoch.savingPercent}% ${epoch.beforePercent}%→${epoch.afterPercent}% 蒸馏=${JSON.stringify(epoch.distill?.totals ?? null)} skip=${epoch.distill?.skipReason ?? '-'}`
        )
      console.info(
        `  📊 ctx=${snapshot.percent}% · 本轮 ${usage.requests} 次请求 ${usage.totalTokens} tok(缓存读 ${usage.cacheReadTokens})· 迁移 ${ledgerDelta.migrations}(${JSON.stringify(ledgerDelta.byCause)}) fault ${ledgerDelta.faults}`
      )
      console.info(`  ⏱ ${((Date.now() - startedAt) / 1000).toFixed(0)}s`)

      await writeFile(
        join(RUN_DIR, 'progress.json'),
        JSON.stringify({ sessionId: SESSION, arm: ARM, cap: CAP, records }, null, 2)
      )
    }
  } finally {
    await restoreGovernance(savedGovernance)
  }

  const ledgerFinal = readMigrationLedger()
  const sweep = records.find((row) => row.round === 'G8-needle-sweep')?.score?.needles ?? null
  const order = records.find((row) => row.round === 'G9-order-probe')?.score?.order ?? null
  const fabrication =
    records.find((row) => row.round === 'G10-fabrication-probe')?.score?.fabrication ?? null
  const epochs = records.map((row) => row.epoch).filter(Boolean)
  const appliedEpochs = epochs.filter((entry) => entry.applied)
  const lastDistillTotals = [...epochs].reverse().find((entry) => entry.distill?.totals)?.distill?.totals ?? null
  const distillRequested = lastDistillTotals?.requested ?? 0

  // 评分卡口径的治理指标(run.mjs 直接转发给 recordRun)。
  const governance = {
    arm: ARM,
    cap: CAP,
    epochCount: appliedEpochs.length,
    avgEpochSavingPercent: appliedEpochs.length
      ? Number(
          (appliedEpochs.reduce((sum, e) => sum + (e.savingPercent ?? 0), 0) / appliedEpochs.length).toFixed(1)
        )
      : null,
    finalCtxPercent: records.at(-1)?.percent ?? null,
    needleRetentionPercent: sweep?.retentionPercent ?? null,
    needleDecoyed: sweep?.decoyed ?? null,
    needleByDepth: sweep?.byDepth ?? null,
    orderPreserved: order?.ordered ?? null,
    fabricated: fabrication?.fabricated ?? null,
    faults: ledgerFinal.faults,
    migrations: ledgerFinal.migrations,
    migrationsByCause: ledgerFinal.byCause,
    migrationTokensSaved: ledgerFinal.tokensSaved,
    distillTotals: lastDistillTotals,
    distillAcceptRate:
      distillRequested > 0
        ? Number((((lastDistillTotals?.accepted ?? 0) / distillRequested) * 100).toFixed(1))
        : null,
    // 缓存命中是 RQ2 的命脉:provider 一条都没报过缓存字段时必须显式说"不可观测",
    // 否则 0 会被读成"缓存一次都没命中",两者的结论完全相反。
    cacheObservable,
    cacheReadTokens: cacheObservable ? totals.cacheReadTokens : null,
    cacheHitPercent:
      cacheObservable && totals.inputTokens > 0
        ? Number(((totals.cacheReadTokens / totals.inputTokens) * 100).toFixed(1))
        : null,
    tokens: totals,
  }

  await writeFile(
    join(RUN_DIR, 'report.json'),
    JSON.stringify(
      { sessionId: SESSION, arm: ARM, cap: CAP, failedRounds, total: records.length, governance, records },
      null,
      2
    )
  )

  console.info(`\n▶ 治理测量完成（臂 ${ARM}）`)
  console.info(`  epoch ${governance.epochCount} 次 · 平均省 ${governance.avgEpochSavingPercent}% · 收尾占用 ${governance.finalCtxPercent}%`)
  console.info(`  针保持率 ${governance.needleRetentionPercent}%（被草稿带偏 ${governance.needleDecoyed}）· 顺序保持=${governance.orderPreserved} · 编造=${governance.fabricated}`)
  console.info(`  fault ${governance.faults} · 迁移 ${governance.migrations} ${JSON.stringify(governance.migrationsByCause)}`)
  console.info(`  蒸馏 ${JSON.stringify(governance.distillTotals)} 接受率 ${governance.distillAcceptRate}%`)
  console.info(
    governance.cacheObservable
      ? `  token ${totals.totalTokens}（输入 ${totals.inputTokens}，缓存读 ${totals.cacheReadTokens} = ${governance.cacheHitPercent}%）· $${totals.costUsd}`
      : `  token ${totals.totalTokens} · $${totals.costUsd} ·（本 provider 未报缓存字段，缓存命中不可观测）`
  )
  console.info(`  ${RUN_DIR}/report.json`)
  if (failedRounds > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
