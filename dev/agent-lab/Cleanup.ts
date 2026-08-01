// 用途：清扫连续旅程在 Desktop app 里留下的垃圾——侧边栏注册表条目、会话目录与夹具工作区。
import { execFile } from 'node:child_process'
import { copyFile, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

// 驱动只铸造这一个前缀（VelarHooksDriver 的 `lab-<trialId>-<uuid>` 与影子会话 `lab-shadow-<uuid>`）。
// 真实用户会话是 `session-<时间戳>-<序号>`，不会撞上；点名删别的用 --ids。
const LabSessionPrefix = 'lab-'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ChatStorageRoot = join(DesktopRoot, '.data', 'storage', 'chat')
const RegistryPath = join(ChatStorageRoot, 'folders.json')
const SessionsRoot = join(ChatStorageRoot, 'sessions')

function fixtureRoot(): string {
  return resolve(process.env.VELAR_AGENT_LAB_WORKSPACES ?? join(tmpdir(), 'velaros-agent-lab-v3'))
}

interface FolderRecord {
  readonly id: string
  readonly memberSessionIds?: readonly string[]
  readonly activeMemberSessionId?: string | null
}

interface FolderRegistry {
  activeFolderId?: string | null
  folders: FolderRecord[]
}

export interface CleanupPlan {
  readonly folderIds: readonly string[]
  readonly sessionDirectories: readonly string[]
  readonly fixtureDirectories: readonly string[]
  readonly registryFolderCount: number
}

/**
 * 只认「本仓的 Electron 主进程」。曾用 `pgrep -f "bun run dev"` 误伤其它项目的 dev 服务器，
 * 导致 app 已停仍拒绝清扫——匹配串必须钉死在本仓路径上。
 */
export async function desktopAppRunning(): Promise<boolean> {
  return execFileAsync('pgrep', ['-f', join(DesktopRoot, 'node_modules/.bun/electron')])
    .then((result) => result.stdout.trim().length > 0)
    .catch(() => false)
}

async function readRegistry(): Promise<FolderRegistry | null> {
  return readFile(RegistryPath, 'utf8')
    .then((raw) => JSON.parse(raw) as FolderRegistry)
    .catch(() => null)
}

async function readDirectoryNames(root: string): Promise<readonly string[]> {
  return readdir(root, { withFileTypes: true })
    .then((entries) => entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name))
    .catch(() => [])
}

function isLabOwned(id: string, targetIds: ReadonlySet<string>): boolean {
  return id.startsWith(LabSessionPrefix) || targetIds.has(id)
}

function folderIsLabOwned(folder: FolderRecord, targetIds: ReadonlySet<string>): boolean {
  const members = [...(folder.memberSessionIds ?? []), folder.activeMemberSessionId ?? '']
  return members.some((member) => member && isLabOwned(String(member), targetIds))
}

export async function planCleanup(targetIds: ReadonlySet<string> = new Set()): Promise<CleanupPlan> {
  const registry = await readRegistry()
  const folders = registry?.folders ?? []
  const [sessionNames, fixtureNames] = await Promise.all([
    readDirectoryNames(SessionsRoot),
    readDirectoryNames(fixtureRoot()),
  ])
  return {
    folderIds: folders
      .filter((folder) => folderIsLabOwned(folder, targetIds))
      .map((folder) => folder.id),
    sessionDirectories: sessionNames.filter((name) => isLabOwned(name, targetIds)),
    // 夹具根是练习场专属目录，里面的每个工作区都由某次 trial 铸造。
    fixtureDirectories: fixtureNames,
    registryFolderCount: folders.length,
  }
}

export interface CleanupResult {
  readonly removedFolders: number
  readonly removedSessions: number
  readonly removedFixtures: number
  readonly registryBackupPath: string | null
}

export async function applyCleanup(plan: CleanupPlan): Promise<CleanupResult> {
  const registry = await readRegistry()
  let registryBackupPath: string | null = null
  if (registry && plan.folderIds.length > 0) {
    registryBackupPath = `${RegistryPath}.bak-${Date.now()}`
    await copyFile(RegistryPath, registryBackupPath)
    const doomed = new Set(plan.folderIds)
    registry.folders = registry.folders.filter((folder) => !doomed.has(folder.id))
    if (registry.activeFolderId && doomed.has(registry.activeFolderId)) {
      registry.activeFolderId = registry.folders[0]?.id ?? null
    }
    await writeFile(RegistryPath, JSON.stringify(registry), 'utf8')
  }
  for (const name of plan.sessionDirectories) {
    await rm(join(SessionsRoot, name), { recursive: true, force: true })
  }
  for (const name of plan.fixtureDirectories) {
    await rm(join(fixtureRoot(), name), { recursive: true, force: true })
  }
  return {
    removedFolders: registryBackupPath ? plan.folderIds.length : 0,
    removedSessions: plan.sessionDirectories.length,
    removedFixtures: plan.fixtureDirectories.length,
    registryBackupPath,
  }
}

export function describePlan(plan: CleanupPlan): string {
  const lines = [
    `注册表：${plan.registryFolderCount} 个 folder，其中练习场留下的 ${plan.folderIds.length} 个`,
    `会话目录：${plan.sessionDirectories.length} 个`,
    `夹具工作区：${plan.fixtureDirectories.length} 个（${fixtureRoot()}）`,
  ]
  for (const name of plan.sessionDirectories.slice(0, 10)) lines.push(`  将删会话：${name}`)
  if (plan.sessionDirectories.length > 10) {
    lines.push(`  …另 ${plan.sessionDirectories.length - 10} 个`)
  }
  return `${lines.join('\n')}\n`
}
