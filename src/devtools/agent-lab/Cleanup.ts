// 用途：清扫连续旅程在 Desktop app 里留下的垃圾——侧边栏注册表条目、会话目录与夹具工作区。
import { execFile } from 'node:child_process'
import { copyFile, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { resolveAgentLabFixtureRoot } from './Fixtures'

const execFileAsync = promisify(execFile)

// 驱动只铸造这一个前缀（稳定真题会话 `lab-real-tasks-*`、一次性探针与影子会话）。
// 真实用户会话是 `session-<时间戳>-<序号>`，不会撞上；点名删别的用 --ids。
const LabSessionPrefix = 'lab-'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const ChatStorageRoot = join(DesktopRoot, '.velaros', 'data', 'storage', 'chat')
const RegistryPath = join(ChatStorageRoot, 'folders.json')
const SessionsRoot = join(ChatStorageRoot, 'sessions')
const AgentLabArtifactsRoot = join(DesktopRoot, 'artifacts', 'agent-lab')
const SidecarRoots = Object.freeze({
  ledger: join(ChatStorageRoot, 'ledger'),
  'execution-spans': join(ChatStorageRoot, 'execution-spans'),
  'context-migrations': join(DesktopRoot, '.velaros', 'data', 'storage', 'context-migrations'),
})
type SidecarPartition = keyof typeof SidecarRoots

export interface CleanupSidecarFile {
  readonly partition: SidecarPartition
  readonly name: string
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
  readonly emptyFolderIds: readonly string[]
  readonly sessionDirectories: readonly string[]
  readonly fixtureDirectories: readonly string[]
  readonly sidecarFiles: readonly CleanupSidecarFile[]
  readonly attemptFiles: readonly string[]
  readonly registryFolderCount: number
}

/** 只认本仓 node_modules 下真正的 Electron 进程，不依赖 Bun 当前采用哪种包目录布局。 */
export function processListHasDesktopApp(stdout: string): boolean {
  const dependencyRoot = `${join(DesktopRoot, 'node_modules')}/`
  return stdout
    .split('\n')
    .some(
      (line) =>
        line.includes(dependencyRoot) && line.includes('Electron.app/Contents/MacOS/Electron')
    )
}

export async function desktopAppRunning(): Promise<boolean> {
  return execFileAsync('pgrep', ['-fal', join(DesktopRoot, 'node_modules')])
    .then((result) => processListHasDesktopApp(result.stdout))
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

async function readFileNames(root: string): Promise<readonly string[]> {
  return readdir(root, { withFileTypes: true })
    .then((entries) => entries.filter((entry) => entry.isFile()).map((entry) => entry.name))
    .catch(() => [])
}

function isLabOwned(id: string, targetIds: ReadonlySet<string>): boolean {
  return id.startsWith(LabSessionPrefix) || targetIds.has(id)
}

function folderIsLabOwned(folder: FolderRecord, targetIds: ReadonlySet<string>): boolean {
  if (isLabOwned(folder.id, targetIds)) return true
  const members = [...(folder.memberSessionIds ?? []), folder.activeMemberSessionId ?? '']
  return members.some((member) => member && isLabOwned(String(member), targetIds))
}

/**
 * Session sidecars use `<safe-session-id>.<kind>` names. Prefix ownership is only
 * granted to Agent Lab's reserved `lab-` namespace; explicit ids must end at the
 * filename separator so `session-1` cannot capture `session-10`.
 */
export function sidecarBelongsToCleanup(
  name: string,
  targetSessionIds: ReadonlySet<string>
): boolean {
  if (name.startsWith(LabSessionPrefix)) return true
  return [...targetSessionIds].some((id) => name.startsWith(`${id}.`))
}

export function attemptRecordBelongsToCleanup(
  value: unknown,
  targetSessionIds: ReadonlySet<string>
): boolean {
  if (!value || typeof value !== 'object') return false
  const record = value as { schema?: unknown; memberSessionId?: unknown }
  return (
    (record.schema === 'velaros/agent-lab-attempt@1' ||
      record.schema === 'velaros/agent-lab-attempt@2' ||
      record.schema === 'velaros/agent-lab-attempt@3') &&
    typeof record.memberSessionId === 'string' &&
    isLabOwned(record.memberSessionId, targetSessionIds)
  )
}

async function readAttemptFiles(
  root: string,
  targetSessionIds: ReadonlySet<string>
): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(
    entries.map(async (entry): Promise<readonly string[]> => {
      const path = join(root, entry.name)
      if (entry.isDirectory()) return readAttemptFiles(path, targetSessionIds)
      if (!entry.isFile() || basename(root) !== 'attempts' || !entry.name.endsWith('.json'))
        return []
      const value = await readFile(path, 'utf8')
        .then((raw) => JSON.parse(raw) as unknown)
        .catch(() => null)
      return attemptRecordBelongsToCleanup(value, targetSessionIds) ? [path] : []
    })
  )
  return nested.flat()
}

export async function planCleanup(
  targetIds: ReadonlySet<string> = new Set()
): Promise<CleanupPlan> {
  const registry = await readRegistry()
  const folders = registry?.folders ?? []
  const sidecarPartitions = Object.keys(SidecarRoots) as SidecarPartition[]
  const [sessionNames, fixtureNames, ...sidecarNames] = await Promise.all([
    readDirectoryNames(SessionsRoot),
    readDirectoryNames(resolveAgentLabFixtureRoot()),
    ...sidecarPartitions.map((partition) => readFileNames(SidecarRoots[partition])),
  ])
  const emptyFolderIds = folders
    .filter((folder) => (folder.memberSessionIds ?? []).length === 0)
    .map((folder) => folder.id)
  const emptyFolderIdSet = new Set(emptyFolderIds)
  const doomedFolders = folders.filter(
    (folder) => folderIsLabOwned(folder, targetIds) || emptyFolderIdSet.has(folder.id)
  )
  const targetSessionIds = new Set([
    ...targetIds,
    ...sessionNames.filter((name) => isLabOwned(name, targetIds)),
    ...doomedFolders.flatMap((folder) => [
      folder.id,
      ...(folder.memberSessionIds ?? []),
      ...(folder.activeMemberSessionId ? [folder.activeMemberSessionId] : []),
    ]),
  ])
  const attemptFiles = await readAttemptFiles(AgentLabArtifactsRoot, targetSessionIds)
  return {
    folderIds: doomedFolders.map((folder) => folder.id),
    emptyFolderIds,
    sessionDirectories: sessionNames.filter((name) => isLabOwned(name, targetIds)),
    // 夹具根是练习场专属目录，里面的每个工作区都由某次 trial 铸造。
    fixtureDirectories: fixtureNames,
    sidecarFiles: sidecarPartitions.flatMap((partition, index) =>
      sidecarNames[index]!.filter((name) => sidecarBelongsToCleanup(name, targetSessionIds)).map(
        (name) => ({ partition, name })
      )
    ),
    attemptFiles,
    registryFolderCount: folders.length,
  }
}

export interface CleanupResult {
  readonly removedFolders: number
  readonly removedSessions: number
  readonly removedFixtures: number
  readonly removedSidecars: number
  readonly removedAttempts: number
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
    await rm(join(resolveAgentLabFixtureRoot(), name), { recursive: true, force: true })
  }
  for (const sidecar of plan.sidecarFiles) {
    await rm(join(SidecarRoots[sidecar.partition], sidecar.name), { force: true })
  }
  for (const path of plan.attemptFiles) {
    await rm(path, { force: true })
  }
  return {
    removedFolders: registryBackupPath ? plan.folderIds.length : 0,
    removedSessions: plan.sessionDirectories.length,
    removedFixtures: plan.fixtureDirectories.length,
    removedSidecars: plan.sidecarFiles.length,
    removedAttempts: plan.attemptFiles.length,
    registryBackupPath,
  }
}

export function describePlan(plan: CleanupPlan): string {
  const lines = [
    `注册表：${plan.registryFolderCount} 个 folder，其中将清理 ${plan.folderIds.length} 个（空 folder ${plan.emptyFolderIds.length} 个）`,
    `会话目录：${plan.sessionDirectories.length} 个`,
    `夹具工作区：${plan.fixtureDirectories.length} 个（${resolveAgentLabFixtureRoot()}）`,
    `会话旁账：${plan.sidecarFiles.length} 个（账本 / 执行观测 / 上下文迁移）`,
    `恢复记录：${plan.attemptFiles.length} 个`,
  ]
  for (const name of plan.sessionDirectories.slice(0, 10)) lines.push(`  将删会话：${name}`)
  if (plan.sessionDirectories.length > 10) {
    lines.push(`  …另 ${plan.sessionDirectories.length - 10} 个`)
  }
  return `${lines.join('\n')}\n`
}
