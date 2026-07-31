// agent-lab run manifest:一次跑分的**可对比元数据**,以及 run 归档的唯一读写口。
//
// 为什么要这层:归档以前只有「逐轮记录」,没有 run 级身份——哪条电池、哪个引擎/模型、哪个空间、
// 产品自身是哪个 commit、被测项目是哪个 commit、治理臂/runProfile/权限档是什么。少了这层,
// 「这次比上次差」分不清是**产品退化**还是**任务变难**,横向对比与回归分析都无从下手。
// `harness` 里那两个 SHA 就是回归分析的锚。
//
// 形状(report.json / progress.json 同形):
//   { manifest: {...}, rounds: [...], ...电池自有字段(failures/findings/governance/inspections…) }
// 历史归档是旧形状(`{sessionId, passed, total, records}`,更早还有纯数组)——读侧一律走
// `runReportView()` 兼容三种形状,**不做迁移**:历史归档是当时的事实,重写它等于伪造历史。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')
const PLATFORM_ROOT = resolve(REPO_ROOT, '..', 'VelarOS-Platform')

/** 配置快照允许落盘的 chat 配置键(白名单):严禁整块 dump——那里有 provider 凭据。 */
const ChatConfigSnapshotKeys = Object.freeze([
  'provider',
  'model',
  'reasoningLevel',
  'runProfile',
  'goalMode',
  'pureChatMode',
  'contextGovernance',
])
/** system 配置只收「像权限档」的标量键(按名匹配,凭据类字段天然匹配不上)。 */
const SystemConfigKeyPattern = /permission|approval|risk|dangerous|confirm/i

function gitIdentity(root) {
  if (!existsSync(join(root, '.git'))) return null
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return {
      sha: git(['rev-parse', 'HEAD']),
      shortSha: git(['rev-parse', '--short', 'HEAD']),
      branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
      // 脏工作树的成绩不能当基线:同一个 SHA 可以对应任意未提交改动。
      dirty: git(['status', '--porcelain']).length > 0,
    }
  } catch {
    return null
  }
}

let harnessCache = null

/**
 * 产品自身的代码身份(Desktop 壳 + Platform 单仓)。进程内缓存一次:同一次跑分中间不会换 commit,
 * 而 git 调用在每轮写 progress 时都会发生。
 */
export function harnessIdentity() {
  if (!harnessCache) {
    const desktop = gitIdentity(REPO_ROOT)
    const platform = gitIdentity(PLATFORM_ROOT)
    harnessCache = {
      desktopGitSha: desktop?.sha ?? null,
      desktopBranch: desktop?.branch ?? null,
      desktopDirty: desktop?.dirty ?? null,
      platformGitSha: platform?.sha ?? null,
      platformBranch: platform?.branch ?? null,
      platformDirty: platform?.dirty ?? null,
    }
  }
  return harnessCache
}

/** 被测项目的代码身份(不是 git 仓就只留路径)。 */
export function workspaceIdentity(rootPath) {
  if (!rootPath) return { rootPath: null, gitSha: null, dirty: null }
  const identity = gitIdentity(rootPath)
  return { rootPath, gitSha: identity?.sha ?? null, dirty: identity?.dirty ?? null }
}

function pickConfigSnapshot(chatConfig, systemConfig) {
  const snapshot = {}
  for (const key of ChatConfigSnapshotKeys) {
    if (chatConfig && chatConfig[key] !== undefined) snapshot[key] = chatConfig[key]
  }
  for (const [key, value] of Object.entries(systemConfig ?? {})) {
    if (!SystemConfigKeyPattern.test(key)) continue
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) snapshot[key] = value
  }
  return snapshot
}

/**
 * 从**运行中的 app** 补齐 manifest 里只有真机才知道的部分(空间 / 引擎与模型 / 配置快照)。
 * 全程 best-effort:app 没跑、命令被内测门拒(FEATURE_GATED)一律回落 null——元数据缺失
 * 不允许把一次跑分的归档写失败。
 */
export async function probeRunEnvironment(sessionId) {
  const probe = { space: null, engine: null, config: null }
  if (!sessionId) return probe
  let command
  try {
    ;({ command } = await import('./client.mjs'))
  } catch {
    return probe
  }
  // 元数据探测一律短重试:app 不在线时不该把一次本地写盘拖成几十秒的空转。
  const probeRetry = { retries: 1, backoffMs: 500 }
  const debug = await command({ kind: 'get_debug', sessionId, limit: 3 }, probeRetry).catch(() => null)
  const data = debug?.data ?? null
  if (data) {
    probe.space = typeof data.space === 'string' ? data.space : null
    const turn = (data.turns ?? []).at(-1) ?? null
    const model = turn?.model ?? null
    probe.engine = {
      // 外部引擎(codex / claude-code)由 --matrix 运行器用环境变量声明;内部 agent 恒 'velar'。
      kind: process.env.VELAR_LAB_ENGINE_KIND ?? 'velar',
      provider: model?.provider ?? null,
      model: model?.model ?? null,
      providerModel: model?.providerModel ?? null,
      contextWindow: model?.contextWindow ?? null,
      reasoningOrThinking: turn?.runProfileTelemetry?.profile ?? null,
      enabledToolCategories: turn?.enabledToolCategories ?? null,
    }
  }
  const chat = await command({ kind: 'config_op', op: 'get', key: 'chat' }, probeRetry).catch(() => null)
  const system = await command({ kind: 'config_op', op: 'get', key: 'system' }, probeRetry).catch(() => null)
  const chatConfig = chat?.data?.value ?? chat?.data?.config ?? chat?.data ?? null
  const systemConfig = system?.data?.value ?? system?.data?.config ?? system?.data ?? null
  const snapshot = pickConfigSnapshot(chatConfig, systemConfig)
  probe.config = {
    ...snapshot,
    governanceArm: process.env.VELAR_GOVERNANCE_ARM ?? null,
  }
  return probe
}

/** 电池启动时建 manifest 骨架(纯本地信息,不碰 app)。 */
export function createRunManifest({
  battery,
  suiteId = process.env.VELAR_LAB_SUITE ?? null,
  sessionId = null,
  space = null,
  workspaceRoot = null,
  startedAt = Date.now(),
  notes = null,
} = {}) {
  return {
    schema: 'agent-lab/run-manifest@1',
    battery: battery ?? basename(process.argv[1] ?? 'unknown', '.mjs'),
    suiteId,
    sessionId,
    space,
    startedAt,
    finishedAt: null,
    exitReason: 'unknown',
    passedRounds: null,
    totalRounds: null,
    engine: null,
    workspace: workspaceIdentity(workspaceRoot),
    harness: harnessIdentity(),
    config: null,
    watchdog: null,
    notes,
  }
}

// ─── 归档写(唯一口) ──────────────────────────────────────────────────────────

function splitLegacyReport(report) {
  const {
    sessionId = null,
    passed = null,
    total = null,
    records = null,
    results = null,
    rounds = null,
    manifest = null,
    ...rest
  } = report ?? {}
  return { sessionId, passed, total, rounds: rounds ?? records ?? results ?? [], manifest, rest }
}

async function writeRunArchive(runDir, fileName, report, hints, { probe }) {
  const { sessionId, passed, total, rounds, manifest: given, rest } = splitLegacyReport(report)
  const manifest = given ?? createRunManifest({ ...hints, sessionId })
  manifest.sessionId = manifest.sessionId ?? sessionId
  manifest.space = hints?.space ?? manifest.space
  // 被测项目的路径:电池早就把它写在报告里了(`projectRoot`/`labDir`/`root`),按约定取比让
  // 16 块电池各自再传一遍 hints 少一条会漏的手工线。
  const workspaceRoot = hints?.workspaceRoot ?? rest.projectRoot ?? rest.labDir ?? rest.root ?? null
  if (workspaceRoot && !manifest.workspace?.rootPath) manifest.workspace = workspaceIdentity(workspaceRoot)
  manifest.passedRounds = passed ?? manifest.passedRounds
  manifest.totalRounds = total ?? (Array.isArray(rounds) ? rounds.length : manifest.totalRounds)
  manifest.finishedAt = Date.now()
  if (hints?.exitReason) manifest.exitReason = hints.exitReason
  // 掐断账本走 watchdog 的进程内账(同一个电池进程),电池不用逐个把它抬进来。
  try {
    const { watchdogLedger } = await import('./watchdog.mjs')
    manifest.watchdog = watchdogLedger()
  } catch {
    manifest.watchdog = manifest.watchdog ?? null
  }
  if (probe) {
    const probed = await probeRunEnvironment(manifest.sessionId).catch(() => null)
    if (probed) {
      manifest.space = manifest.space ?? probed.space
      manifest.engine = probed.engine ?? manifest.engine
      manifest.config = probed.config ?? manifest.config
    }
  }
  if (manifest.watchdog?.aborts?.length && manifest.exitReason === 'unknown') {
    manifest.exitReason = 'watchdog-abort'
  }
  mkdirSync(runDir, { recursive: true })
  const payload = { manifest, rounds, ...rest }
  writeFileSync(join(runDir, fileName), `${JSON.stringify(payload, null, 2)}\n`)
  return payload
}

/**
 * 逐轮进度写盘(长跑中途可读)。不探测 app:每轮都探一次纯属浪费,而进度文件只要能复原
 * 「跑到哪了」。engine/config 由收尾的 `writeRunReport` 补齐。
 */
export function writeRunProgress(runDir, report, hints = {}) {
  return writeRunArchive(runDir, 'progress.json', report, hints, { probe: false })
}

/**
 * 收尾报告写盘(唯一口)。入参可以直接是电池原有的那个对象字面量——`records`/`results`
 * 会被收进 `rounds`,`sessionId`/`passed`/`total` 会被收进 manifest,其余字段原样保留。
 */
export function writeRunReport(runDir, report, hints = {}) {
  return writeRunArchive(runDir, 'report.json', report, hints, { probe: hints.probe !== false })
}

/**
 * 事后补写 manifest 字段(run.mjs 用:套件名、电池退出码这些只有调度方知道的事实)。
 * 找不到归档或形状是历史旧形状时静默跳过——不给历史归档硬塞新形状。
 */
export function stampRunManifest(runDir, patch) {
  const path = join(runDir, 'report.json')
  if (!existsSync(path)) return null
  let payload
  try {
    payload = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
  if (!payload?.manifest) return null
  payload.manifest = { ...payload.manifest, ...patch }
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`)
  return payload.manifest
}

// ─── 归档读(兼容三种历史形状) ────────────────────────────────────────────────

/** 读一个 run 目录的归档(report 优先,半截写入时回落 progress)。 */
export function readRunReport(runDir) {
  for (const name of ['report.json', 'progress.json']) {
    const path = join(runDir, name)
    if (!existsSync(path)) continue
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      /* 半截写入,忽略 */
    }
  }
  return null
}

/**
 * 归档 → 统一视图。三种形状都读:
 *   v2   `{manifest, rounds}`
 *   v1   `{sessionId, passed, total, records|results}`(2026-07 起的电池)
 *   v0   纯数组(逐轮记录,更早的 browser-perf 之类)
 * 读侧只认这个视图,别在别处再写一遍形状判断。
 */
export function runReportView(report) {
  if (!report) return { manifest: null, sessionId: null, rounds: [], passed: null, total: null, governance: null, shape: 'missing' }
  if (Array.isArray(report)) return { manifest: null, sessionId: null, rounds: report, passed: null, total: report.length, governance: null, shape: 'v0-array' }
  if (report.manifest) {
    const rounds = report.rounds ?? []
    return {
      manifest: report.manifest,
      sessionId: report.manifest.sessionId ?? null,
      rounds,
      passed: report.manifest.passedRounds ?? null,
      total: report.manifest.totalRounds ?? rounds.length,
      governance: report.governance ?? null,
      shape: 'v2-manifest',
      raw: report,
    }
  }
  const rounds = report.rounds ?? report.records ?? report.results ?? []
  return {
    manifest: null,
    sessionId: report.sessionId ?? null,
    rounds,
    passed: report.passed ?? null,
    total: report.total ?? (rounds.length || null),
    governance: report.governance ?? null,
    shape: 'v1-flat',
    raw: report,
  }
}
