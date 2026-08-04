// 用途：显式把本机 VelarOS 独立仓包链接到 Desktop，不改生产依赖清单。
import { spawnSync } from 'node:child_process'
import { access, lstat, mkdir, readdir, readFile, readlink, rm, symlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const projectsRoot = path.dirname(root)
// @velaros-ai/* 只由 Platform 提供；@velaros/arch-guard 由独立 Arch Guard 仓提供。
const scopes = ['@velaros-ai/', '@velaros/']
const inLinkScopes = (name) => scopes.some((scope) => name?.startsWith(scope))
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'))
const exists = async (file) =>
  access(file).then(
    () => true,
    () => false
  )
const entryExists = async (file) =>
  lstat(file).then(
    () => true,
    () => false
  )
const packageManifests = []

for (const entry of await readdir(path.join(root, 'packages'), { withFileTypes: true })) {
  const manifestPath = path.join(root, 'packages', entry.name, 'package.json')
  if (entry.isDirectory() && (await exists(manifestPath))) {
    packageManifests.push({
      directory: path.dirname(manifestPath),
      manifest: await readJson(manifestPath),
    })
  }
}

const ownNames = new Set(packageManifests.map(({ manifest }) => manifest.name))
const manifests = [
  await readJson(path.join(root, 'package.json')),
  ...packageManifests.map(({ manifest }) => manifest),
]
const externalNames = new Set()

for (const manifest of manifests) {
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      if (inLinkScopes(name) && !ownNames.has(name) && spec !== 'workspace:*') {
        externalNames.add(name)
      }
    }
  }
}

const available = new Map()
const registerAvailablePackage = (manifest, directory, repoName) => {
  if (!inLinkScopes(manifest.name)) return

  if (available.has(manifest.name)) {
    throw new Error(`Package ${manifest.name} is declared by more than one authoritative source`)
  }
  available.set(manifest.name, { directory, manifest, repoName })
}

const sourceRepositories = ['VelarOS-Platform', 'VelarOS-Arch-Guard']
for (const repoName of sourceRepositories) {
  const siblingRoot = path.join(projectsRoot, repoName)
  if (!(await exists(siblingRoot))) continue
  const rootManifestPath = path.join(siblingRoot, 'package.json')
  if (await exists(rootManifestPath)) {
    const manifest = await readJson(rootManifestPath)
    registerAvailablePackage(manifest, siblingRoot, repoName)
  }

  const siblingPackages = path.join(siblingRoot, 'packages')
  if (!(await exists(siblingPackages))) continue
  for (const entry of await readdir(siblingPackages, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const packageDir = path.join(siblingPackages, entry.name)
    const manifestPath = path.join(packageDir, 'package.json')
    if (!(await exists(manifestPath))) continue
    registerAvailablePackage(await readJson(manifestPath), packageDir, repoName)
  }
}

const run = (args, cwd) => {
  const result = spawnSync('bun', args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`bun ${args.join(' ')} failed with exit code ${result.status}`)
  }
}

const linkIntoProject = async (base, name, directory) => {
  const target = path.join(base, 'node_modules', ...name.split('/'))
  await mkdir(path.dirname(target), { recursive: true })
  if (await entryExists(target)) {
    const stat = await lstat(target)
    if (stat.isSymbolicLink()) {
      const current = path.resolve(path.dirname(target), await readlink(target))
      if (current === directory) return
    }
    await rm(target, { recursive: true, force: true })
  }
  await symlink(directory, target, 'dir')
}

const linkedBinOwners = new Map()
const linkPackageBinsIntoProject = async (base, manifest, directory) => {
  const entries =
    typeof manifest.bin === 'string'
      ? [[manifest.name.split('/').at(-1), manifest.bin]]
      : Object.entries(manifest.bin ?? {})

  for (const [command, relativeTarget] of entries) {
    if (!command || typeof relativeTarget !== 'string') continue

    const currentOwner = linkedBinOwners.get(command)
    if (currentOwner && currentOwner !== manifest.name) {
      throw new Error(
        `Local packages ${currentOwner} and ${manifest.name} both declare the ${command} bin`
      )
    }
    linkedBinOwners.set(command, manifest.name)

    const target = path.join(base, 'node_modules', '.bin', command)
    const source = path.join(directory, relativeTarget)
    await mkdir(path.dirname(target), { recursive: true })
    if (await entryExists(target)) {
      const stat = await lstat(target)
      if (stat.isSymbolicLink()) {
        const current = path.resolve(path.dirname(target), await readlink(target))
        if (current === source) continue
      }
      await rm(target, { recursive: true, force: true })
    }
    await symlink(path.relative(path.dirname(target), source), target, 'file')
  }
}

for (const item of packageManifests) {
  run(['link'], item.directory)
  await linkIntoProject(root, item.manifest.name, item.directory)
  await linkPackageBinsIntoProject(root, item.manifest, item.directory)
}

for (const name of externalNames) {
  const candidate = available.get(name)
  if (!candidate) throw new Error(`No sibling checkout provides ${name}`)
  run(['link'], candidate.directory)
  await linkIntoProject(root, name, candidate.directory)
  await linkPackageBinsIntoProject(root, candidate.manifest, candidate.directory)
}

for (const item of packageManifests) {
  const dependencies = { ...item.manifest.dependencies, ...item.manifest.optionalDependencies }
  for (const name of Object.keys(dependencies)) {
    const candidate = available.get(name)
    if (candidate) await linkIntoProject(item.directory, name, candidate.directory)
  }
}

console.log(
  `Registered ${ownNames.size} local package(s); linked ${externalNames.size} external package(s).`
)
for (const name of [...externalNames].sort()) {
  const candidate = available.get(name)
  console.log(
    `  ${name} -> ${candidate.repoName} (${path.relative(projectsRoot, candidate.directory)})`
  )
}
