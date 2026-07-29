/**
 * 用途：workstream 簇所有权门（并行防踩踏三层机械门之一，见 docs/ecosystem-repo-topology.md §七）。
 *
 * 对 `git diff --cached --name-only` 跑：一次提交的暂存文件只许落在 workstreams.json 的
 * 一个簇 + 共享白名单，跨簇即 error、未归类文件即 error；无暂存文件或无 git 环境时静默通过。
 * 目的是把并行实例（含 codex）把 WIP 暂存进 index 的坑变成机械拦截，而不是靠默契。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { matchesAnyGlob, normalizePathSeparators } from '@velaros-ai/arch-guard/plugin'

interface WorkstreamWhitelist {
  readonly rootLevelFilesAreShared: boolean
  readonly globs: readonly string[]
}

interface WorkstreamManifest {
  readonly sharedWhitelist: WorkstreamWhitelist
  readonly clusters: Readonly<Record<string, readonly string[]>>
}

type ManifestResult =
  | { readonly ok: true; readonly manifest: WorkstreamManifest }
  | { readonly ok: false; readonly reason: string }

const ManifestFileName = 'workstreams.json'
// --name-status:拆仓批（K2/U2/B2）的 git rm 暂存删除不算并行 WIP 污染——本门要拦的是
// 并行实例把「写入型」WIP 暂存进 index 的坑；status=D 的纯删除条目在读取层过滤掉。
const GitDiffArgs = ['diff', '--cached', '--name-status', '--no-renames', '-z'] as const

const workstreamOwnership = defineCheck({
  id: 'velaros/workstream-ownership',
  title: 'Workstream Ownership',
  description:
    '一次提交的暂存文件只许落在 workstreams.json 的一个簇 + 共享白名单；跨簇或未归类即 error，无暂存文件时静默通过。',
  verifies: [
    'workstreams.json 是否存在且结构合法。',
    '暂存改动是否全部落在单一 workstream 簇（或共享白名单）内。',
    '暂存改动是否存在未归入任何簇的文件。',
  ],
  tags: ['velaros', 'workstream', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Workstream ownership')

    const manifestPath = resolve(context.rootDir, ManifestFileName)
    if (!existsSync(manifestPath)) {
      section.add(`${ManifestFileName}: 缺少 workstream 簇所有权清单；并行防踩踏门无法执行。`)
      return
    }

    const parsed = readManifest(manifestPath)
    if (!parsed.ok) {
      section.add(`${ManifestFileName}: ${parsed.reason}`)
      return
    }

    const staged = readStagedFiles(context.rootDir)
    // 无暂存文件（常规全量 check / CI 全新检出）或无 git 环境（发布 tarball 内跑 check）：静默通过。
    if (staged === null || staged.length === 0) return

    const { sharedWhitelist, clusters } = parsed.manifest
    const touched = new Map<string, string[]>()
    const unassigned: string[] = []

    for (const rawPath of staged) {
      const relativePath = normalizePathSeparators(rawPath)
      if (isSharedFile(relativePath, sharedWhitelist)) continue

      const cluster = findCluster(relativePath, clusters)
      if (cluster === null) {
        unassigned.push(relativePath)
        continue
      }

      const bucket = touched.get(cluster)
      if (bucket) {
        bucket.push(relativePath)
      } else {
        touched.set(cluster, [relativePath])
      }
    }

    for (const file of unassigned) {
      section.add(
        `${file}: 未归入任何 workstream 簇；请在 ${ManifestFileName} 为其所属簇补 glob，或确认它属于共享白名单。`
      )
    }

    if (touched.size > 1) {
      const entries = [...touched.entries()].sort(([left], [right]) => left.localeCompare(right))
      const names = entries.map(([name]) => name)
      section.add(
        `暂存改动跨越 ${names.length} 个 workstream 簇（${names.join(' / ')}）；一次提交只许落在一个簇 + 共享白名单，请按簇拆分提交。`
      )
      for (const [name, files] of entries) {
        section.add(`  · ${name}: ${files.join(', ')}`)
      }
    }
  },
})

export { workstreamOwnership }

/** 读取并在边界一次性校验 workstreams.json 的结构；结构非法时返回可读原因。 */
function readManifest(manifestPath: string): ManifestResult {
  let raw: string
  try {
    raw = readFileSync(manifestPath, 'utf8')
  } catch {
    return { ok: false, reason: '无法读取文件内容。' }
  }

  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'JSON 解析失败；请检查语法。' }
  }

  const manifest = coerceManifest(json)
  if (manifest === null)
    return {
      ok: false,
      reason:
        '结构非法：需要 { sharedWhitelist: { rootLevelFilesAreShared: boolean, globs: string[] }, clusters: { <name>: { globs: string[] } } }。',
    }

  return { ok: true, manifest }
}

/** 边界解析器：把 unknown JSON 收敛成 WorkstreamManifest，任一字段缺失或类型不符即返回 null。 */
function coerceManifest(value: unknown): WorkstreamManifest | null {
  if (!isRecord(value)) return null

  const whitelistRaw = value.sharedWhitelist
  const clustersRaw = value.clusters
  if (!isRecord(whitelistRaw) || !isRecord(clustersRaw)) return null
  if (typeof whitelistRaw.rootLevelFilesAreShared !== 'boolean') return null
  if (!isStringArray(whitelistRaw.globs)) return null

  const clusters: Record<string, readonly string[]> = {}
  for (const [name, clusterRaw] of Object.entries(clustersRaw)) {
    if (!isRecord(clusterRaw) || !isStringArray(clusterRaw.globs)) return null
    clusters[name] = clusterRaw.globs
  }

  return {
    sharedWhitelist: {
      rootLevelFilesAreShared: whitelistRaw.rootLevelFilesAreShared,
      globs: whitelistRaw.globs,
    },
    clusters,
  }
}

/** 读取暂存文件清单（过滤纯删除条目）；git 不可用时返回 null（门降级为静默通过）。 */
function readStagedFiles(rootDir: string): readonly string[] | null {
  try {
    const output = execFileSync('git', [...GitDiffArgs], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    // -z 的 --name-status 输出形如 status\0path\0status\0path…（--no-renames 下无双路径条目）。
    const tokens = output.split('\0').filter((entry) => entry.length > 0)
    const files: string[] = []
    for (let index = 0; index + 1 < tokens.length; index += 2) {
      const status = tokens[index]!
      const path = tokens[index + 1]!
      if (status.startsWith('D')) continue
      files.push(path)
    }
    return files
  } catch {
    return null
  }
}

/** 共享白名单判定：根级文件（路径无 `/`）与白名单 glob 都算共享，不计入任何簇。 */
function isSharedFile(relativePath: string, whitelist: WorkstreamWhitelist): boolean {
  if (whitelist.rootLevelFilesAreShared && !relativePath.includes('/')) return true
  return matchesAnyGlob(relativePath, whitelist.globs)
}

/** 找出文件所属簇；命中多个簇时取声明顺序的第一个，未命中返回 null。 */
function findCluster(
  relativePath: string,
  clusters: Readonly<Record<string, readonly string[]>>
): string | null {
  for (const [name, globs] of Object.entries(clusters)) {
    if (matchesAnyGlob(relativePath, globs)) return name
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}
