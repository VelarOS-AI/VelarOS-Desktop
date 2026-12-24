// 用途：准备并核对本机发布使用的 Platform 固定依赖快照。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HostRuntime = '@velaros-ai/host-runtime'
const platformSnapshotDirectory = 'build/runtime-packages'

function platformSnapshotSpecification(snapshot, entry) {
  const source = entry.source ?? snapshot
  return `https://github.com/${source.repository}/releases/download/${encodeURIComponent(source.tag)}/${entry.fileName}`
}

export function verifyPlatformSnapshotLock(snapshot, lockfile) {
  if (['overrides', 'resolutions'].some((field) => Object.hasOwn(lockfile, field)))
    throw new Error('Formal dependency lock must not contain overrides or resolutions')
  for (const entry of snapshot.packages) {
    const specification = platformSnapshotSpecification(snapshot, entry)
    const locked = lockfile.packages?.[entry.name]
    const workspaceSpecifications = Object.values(lockfile.workspaces ?? {}).flatMap(
      (workspace) => [workspace.dependencies?.[entry.name], workspace.devDependencies?.[entry.name]]
    )
    if (
      locked?.[0] !== `${entry.name}@${specification}` ||
      locked.at(-1) !== entry.integrity ||
      Object.keys(lockfile.packages ?? {}).some((key) => key.endsWith(`/${entry.name}`)) ||
      workspaceSpecifications.some((value) => value !== undefined && value !== specification) ||
      (lockfile.workspaces?.['']?.dependencies?.[entry.name] ??
        lockfile.workspaces?.['']?.devDependencies?.[entry.name]) !== specification
    )
      throw new Error(`Platform snapshot lock identity mismatch: ${entry.name}`)
  }
}

async function readPlatformSnapshot(root) {
  const snapshot = JSON.parse(
    await readFile(path.join(root, 'resources/runtime-snapshot.json'), 'utf8')
  )
  if (
    snapshot.schemaVersion !== 1 ||
    snapshot.repository !== 'VelarOS-AI/VelarOS-Platform' ||
    !/^v\d+\.\d+\.\d+$/u.test(snapshot.tag ?? '') ||
    !/^[a-f0-9]{40}$/u.test(snapshot.sourceCommit ?? '') ||
    !Array.isArray(snapshot.packages) ||
    snapshot.packages.length === 0
  )
    throw new Error('Invalid Platform snapshot source identity')
  const names = new Set()
  for (const entry of snapshot.packages) {
    if (
      !/^@velaros-ai\/[a-z][a-z0-9-]*$/u.test(entry.name ?? '') ||
      !/^\d+\.\d+\.\d+$/u.test(entry.version ?? '') ||
      entry.fileName !== `${entry.name.replace('@', '').replace('/', '-')}-${entry.version}.tgz` ||
      !/^[a-f0-9]{64}$/u.test(entry.sha256 ?? '') ||
      !/^sha512-[A-Za-z0-9+/]{86}==$/u.test(entry.integrity ?? '') ||
      !Number.isSafeInteger(entry.sizeBytes) ||
      entry.sizeBytes <= 0 ||
      names.has(entry.name)
    )
      throw new Error(`Invalid Platform snapshot package: ${entry.name}`)
    if (entry.name === HostRuntime || Object.hasOwn(entry, 'source')) {
      const host = entry.name === HostRuntime
      if (
        (!host && entry.name !== '@velaros-ai/ui') ||
        entry.source?.repository !== (host ? snapshot.repository : 'VelarOS-AI/VelarOS-UI') ||
        entry.source.tag !== (host ? 'host-runtime@' : 'v') + entry.version ||
        !/^[a-f0-9]{40}$/u.test(entry.source.sourceCommit ?? '')
      )
        throw new Error('Invalid dependency snapshot source: ' + entry.name)
    }
    names.add(entry.name)
  }
  return snapshot
}

async function verifyArchive(file, entry) {
  if (!(await lstat(file)).isFile())
    throw new Error(`Snapshot must be a regular archive: ${entry.name}`)
  const bytes = await readFile(file)
  if (
    bytes.length !== entry.sizeBytes ||
    createHash('sha256').update(bytes).digest('hex') !== entry.sha256 ||
    `sha512-${createHash('sha512').update(bytes).digest('base64')}` !== entry.integrity
  )
    throw new Error(`Platform snapshot integrity mismatch: ${entry.name}`)
  const manifest = JSON.parse(
    execFileSync('tar', ['-xOf', path.basename(file), 'package/package.json'], {
      cwd: path.dirname(file),
      encoding: 'utf8',
    })
  )
  if (['overrides', 'resolutions'].some((field) => Object.hasOwn(manifest, field)))
    throw new Error(
      `Formal snapshot archive must not contain overrides or resolutions: ${entry.name}`
    )
  if (manifest.name !== entry.name || manifest.version !== entry.version) {
    throw new Error(`Platform snapshot package identity mismatch: ${entry.name}`)
  }
}

export async function verifyPlatformSnapshot(root, { downloadMissing = false } = {}) {
  const snapshot = await readPlatformSnapshot(root)
  for (const entry of snapshot.packages) {
    const archive = path.join(root, platformSnapshotDirectory, entry.sha256, entry.fileName)
    try {
      await lstat(archive)
    } catch (error) {
      if (error.code !== 'ENOENT' || !downloadMissing) throw error
      const archiveDirectory = path.dirname(archive)
      await mkdir(archiveDirectory, { recursive: true })
      const staging = await mkdtemp(path.join(archiveDirectory, '.download-'))
      try {
        execFileSync(
          'gh',
          [
            'release',
            'download',
            entry.source?.tag ?? snapshot.tag,
            '--repo',
            entry.source?.repository ?? snapshot.repository,
            '--pattern',
            entry.fileName,
            '--dir',
            staging,
          ],
          { stdio: 'inherit' }
        )
        const downloaded = path.join(staging, entry.fileName)
        await verifyArchive(downloaded, entry)
        await rename(downloaded, archive)
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    }
    await verifyArchive(archive, entry)
  }
  return snapshot
}

/** 发布前从客户端目录解析基础包、能力包和宿主包，拒绝外部调试链接和同版本的错误入口。 */
export async function verifyInstalledPlatform(root, snapshot) {
  const { default: ts } = await import('typescript')
  const lock = ts.parseConfigFileTextToJson(
    'bun.lock',
    await readFile(path.join(root, 'bun.lock'), 'utf8')
  )
  if (lock.error) throw new Error('bun.lock 无法解析')
  verifyPlatformSnapshotLock(snapshot, lock.config)
  const modules = await realpath(path.join(root, 'node_modules'))
  const base = '@velaros-ai/velaros'
  const capabilities = '@velaros-ai/capabilities'
  const resolve = createRequire(path.join(root, 'package.json')).resolve
  const baseEntry = snapshot.packages.find((item) => item.name === base)
  if (
    !baseEntry ||
    snapshot.packages.find((item) => item.name === capabilities)?.version !== baseEntry.version
  )
    throw new Error('Platform base and capabilities must use the same release')
  const baseFile = resolve(base + '/package.json')
  const capabilityFile = resolve(capabilities + '/package.json')
  const ipc = createRequire(path.join(root, 'packages/ipc/package.json'))
  if (
    ipc.resolve(base + '/package.json') !== baseFile ||
    ipc.resolve(capabilities + '/package.json') !== capabilityFile
  )
    throw new Error('IPC and Desktop must load the same Platform packages')
  if (createRequire(capabilityFile).resolve(base + '/package.json') !== baseFile)
    throw new Error('Capabilities and host must load the same Platform instance')
  const entries = [
    [base, '.'],
    [capabilities, './sessions'],
    [HostRuntime, './ConversationExecution'],
    [HostRuntime, './macCoreUpdateReuse.mjs'],
    [HostRuntime, './desktop/windows-update.cjs'],
    [HostRuntime, './desktop/windows-maintenance.ps1'],
  ]
  for (const [name, key] of entries) {
    const file = resolve(name + '/package.json')
    const entry = snapshot.packages.find((item) => item.name === name)
    if (!entry || !(await realpath(file)).startsWith(modules + path.sep))
      throw new Error('Unverified Platform installation or local link: ' + name)
    const archive = path.join(root, platformSnapshotDirectory, entry.sha256, entry.fileName)
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    const exported = manifest.exports?.[key]
    const target = typeof exported === 'string' ? exported : exported?.import
    if (name === HostRuntime && createRequire(file).resolve(base + '/package.json') !== baseFile)
      throw new Error('Host runtime must share the application Platform instance')
    if (!target?.startsWith('./dist/'))
      throw new Error('Missing Platform export: ' + name + ' ' + key)
    const packed = execFileSync(
      'tar',
      ['-xOf', path.basename(archive), 'package/' + target.slice(2)],
      {
        cwd: path.dirname(archive),
      }
    )
    if (
      manifest.name !== name ||
      manifest.version !== entry.version ||
      !packed.equals(await readFile(path.resolve(path.dirname(file), target)))
    )
      throw new Error('Installed Platform differs from verified snapshot: ' + name)
  }
  // 真实包入口必须能加载；同名同版本也可能缺少当前客户端依赖的行为。
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { createSessionTaskHistory } from '@velaros-ai/velaros'
    import { createActEventProjector } from '@velaros-ai/velaros/renderer'
    import { sessionsOperations } from '@velaros-ai/capabilities/sessions'
    const projector = createActEventProjector()
    const pause = { kind: 'output-limit', message: 'paused' }
    const run = projector.applyLive({ type: 'state', runId: 'test', status: 'waiting', pause }).runs.test
    if (!sessionsOperations || run.notice?.kind !== pause.kind || run.failure)
      throw new Error('Platform pause contract mismatch')
    await createSessionTaskHistory().close()
  `,
    ],
    { cwd: root, timeout: 15000 }
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const unexpected = process.argv
    .slice(2)
    .filter((value) => value !== '--verify-only' && value !== '--installed')
  if (unexpected.length) throw new Error(`Unsupported arguments: ${unexpected.join(', ')}`)
  const snapshot = await verifyPlatformSnapshot(root, {
    downloadMissing: process.argv.length === 2,
  })
  if (process.argv.includes('--installed')) {
    await verifyInstalledPlatform(root, snapshot)
  }
  console.info(`Verified ${snapshot.packages.length} dependency snapshot packages`)
}
