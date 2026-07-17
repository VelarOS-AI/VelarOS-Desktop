#!/usr/bin/env bun
// agent-lab 清扫器:删除练习场在 app 里留下的会话垃圾(注册表 + 会话目录)。
//
// 用法(必须先停 app,直接改注册表文件):
//   bun tools/agent-lab/clean.mjs            # 预览将删除什么
//   bun tools/agent-lab/clean.mjs --apply    # 真删(自动备份 folders.json)
//
// 只清 harness 前缀的会话,真实用户会话零触碰。
import { execSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA = join(HERE, '..', '..', '.data', 'storage', 'chat')

// 电池造的会话 id 前缀;加新电池若用新前缀,记得同步这里。
const JUNK_SESSION_PREFIXES = [
  'bridge-probe',
  'friction-',
  'agentlab-',
  'marathon-',
  'journey-',
  'bgjob-',
  'labp',
  'lab-',
  'hookseed',
  'hook-trunc-',
  'hook-lab',
  'session-hook-',
  'trunc-',
]
// harness 实验项目的 placeholder 工作区路径特征。
const JUNK_WORKSPACE_MARKERS = ['VelarLab', 'agent-lab-runs', 'tools-agent-lab-runs']

function appRunning() {
  // 只认「本仓的 Electron 主进程」：注册表内存态由它持有。曾用 pgrep "bun run dev" 误伤
  // 其他项目(如 AirJelly)的 dev 服务器——任何仓的 dev 命令都会命中,导致 app 已停仍拒绝清扫。
  const repoRoot = new URL('../../', import.meta.url).pathname.replace(/\/$/, '')
  try {
    const out = execSync(
      `pgrep -f ${JSON.stringify(`${repoRoot}/node_modules/.bun/electron`)} || true`,
      { encoding: 'utf8' }
    ).trim()
    return out.length > 0
  } catch {
    return false
  }
}

function isJunkSessionId(id) {
  return JUNK_SESSION_PREFIXES.some((p) => id.startsWith(p))
}

// --ids a,b,c:点名删除指定会话 id(用于清理不匹配前缀的一次性垃圾,如只回敷衍话的废会话)。
function readTargetIds() {
  const index = process.argv.indexOf('--ids')
  if (index === -1 || !process.argv[index + 1]) return new Set()
  return new Set(
    process.argv[index + 1]
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
  )
}

function main() {
  const apply = process.argv.includes('--apply')
  const targetIds = readTargetIds()
  if (apply && appRunning()) {
    console.error('app 正在运行。清扫直接改注册表文件,必须先停 app(否则内存态会覆写回去)。')
    process.exit(1)
  }

  const regPath = join(DATA, 'folders.json')
  const registry = JSON.parse(readFileSync(regPath, 'utf8'))
  const junkFolders = registry.folders.filter((f) => {
    const ids = [...(f.memberSessionIds ?? []), f.activeMemberSessionId ?? ''].map(String)
    return ids.some(
      (i) =>
        isJunkSessionId(i) ||
        targetIds.has(i) ||
        JUNK_WORKSPACE_MARKERS.some((m) => i.includes(m))
    )
  })
  const junkSessionIds = new Set()
  for (const f of junkFolders) for (const m of f.memberSessionIds ?? []) junkSessionIds.add(String(m))

  const sessionsDir = join(DATA, 'sessions')
  const orphanDirs = readdirSync(sessionsDir).filter(
    (name) =>
      isJunkSessionId(name) ||
      targetIds.has(name) ||
      (name.startsWith('placeholder-session-workbench') &&
        JUNK_WORKSPACE_MARKERS.some((m) => name.includes(m)))
  )

  console.info(`注册表:${registry.folders.length} folders,其中垃圾 ${junkFolders.length}`)
  console.info(`会话目录:垃圾/孤儿 ${new Set([...junkSessionIds, ...orphanDirs]).size} 个`)

  if (!apply) {
    for (const f of junkFolders.slice(0, 10))
      console.info(`  将删 folder:${f.id}(${f.activeMemberSessionId ?? '?'})`)
    if (junkFolders.length > 10) console.info(`  …另 ${junkFolders.length - 10} 个`)
    console.info('\n预览模式。真删:先停 app,再 bun tools/agent-lab/clean.mjs --apply')
    return
  }

  const backup = `${regPath}.bak-${Date.now()}`
  cpSync(regPath, backup)
  const junkIds = new Set(junkFolders.map((f) => f.id))
  registry.folders = registry.folders.filter((f) => !junkIds.has(f.id))
  if (registry.activeFolderId && junkIds.has(registry.activeFolderId)) {
    registry.activeFolderId = registry.folders[0]?.id ?? null
  }
  writeFileSync(regPath, JSON.stringify(registry))

  let removed = 0
  for (const name of new Set([...junkSessionIds, ...orphanDirs])) {
    const dir = join(sessionsDir, name)
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true })
      removed += 1
    }
  }
  console.info(`✅ 已清:${junkFolders.length} folders + ${removed} 会话目录。注册表备份:${backup}`)
}

main()
