// 用途：按 manifest 更新私有包锁，并验证版本、来源和 manifest 不变性。
import { spawnSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DependencyFields = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
]
const IgnoredDirectories = new Set([
  '.git',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'release',
])
const SupportedArguments = new Set(['--validate-only'])
const GitHubPackagesHost = 'npm.pkg.github.com'

export class PrivatePackageLockRefresher {
  constructor({
    repositoryRoot,
    parseLockfile,
    satisfiesRange,
    runCommand = spawnSync,
  }) {
    this.repositoryRoot = repositoryRoot
    this.parseLockfile = parseLockfile
    this.satisfiesRange = satisfiesRange
    this.runCommand = runCommand
  }

  async run({ validateOnly = false } = {}) {
    const manifests = await this.readPackageManifests()
    const workspacePackageNames = new Set(
      manifests.map(({ manifest }) => manifest.name).filter(Boolean)
    )
    const requirements = this.collectExternalRequirements(
      manifests,
      workspacePackageNames
    )
    const packageNames = [
      ...new Set(requirements.map(({ packageName }) => packageName)),
    ].sort()

    if (packageNames.length === 0) {
      throw new Error(
        'No external @velaros-ai packages were found in repository manifests.'
      )
    }
    if (!validateOnly) await this.updateByManifest(requirements, manifests)
    await this.validateLockfile(requirements)

    return { packageNames, requirementCount: requirements.length }
  }

  async readPackageManifests() {
    const manifestPaths = await this.collectManifestPaths(this.repositoryRoot)
    return Promise.all(
      manifestPaths.map(async (manifestPath) => {
        const source = await readFile(manifestPath, 'utf8')
        return {
          manifest: JSON.parse(source),
          manifestPath,
          source,
          workspaceKey: this.toWorkspaceKey(manifestPath),
        }
      })
    )
  }

  async collectManifestPaths(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    const nestedPaths = await Promise.all(
      entries.map(async (entry) => {
        if (entry.isDirectory()) {
          if (IgnoredDirectories.has(entry.name)) return []
          return this.collectManifestPaths(path.join(directory, entry.name))
        }
        return entry.isFile() && entry.name === 'package.json'
          ? [path.join(directory, entry.name)]
          : []
      })
    )
    return nestedPaths.flat().sort()
  }

  toWorkspaceKey(manifestPath) {
    const relativeDirectory = path.relative(
      this.repositoryRoot,
      path.dirname(manifestPath)
    )
    return relativeDirectory.split(path.sep).join('/')
  }

  collectExternalRequirements(packageManifests, workspacePackageNames) {
    const requirements = []
    for (const { manifest, manifestPath, workspaceKey } of packageManifests) {
      for (const field of DependencyFields) {
        for (const [packageName, range] of Object.entries(
          manifest[field] ?? {}
        )) {
          if (
            !packageName.startsWith('@velaros-ai/') ||
            workspacePackageNames.has(packageName) ||
            range.startsWith('workspace:')
          ) {
            continue
          }
          requirements.push({
            field,
            manifestPath,
            packageName,
            range,
            workspaceKey,
          })
        }
      }
    }
    return requirements.sort((left, right) =>
      `${left.manifestPath}:${left.field}:${left.packageName}`.localeCompare(
        `${right.manifestPath}:${right.field}:${right.packageName}`
      )
    )
  }

  async updateByManifest(requirements, manifests) {
    const packageNamesByManifest = new Map()
    for (const { manifestPath, packageName } of requirements) {
      const packageNames = packageNamesByManifest.get(manifestPath) ?? new Set()
      packageNames.add(packageName)
      packageNamesByManifest.set(manifestPath, packageNames)
    }

    const manifestUpdates = [...packageNamesByManifest.entries()].sort(
      ([leftManifest], [rightManifest]) =>
        leftManifest.localeCompare(rightManifest)
    )
    for (const [manifestPath, packageNameSet] of manifestUpdates) {
      const packageNames = [...packageNameSet].sort()
      const result = this.runCommand(
        'bun',
        ['update', ...packageNames, '--lockfile-only', '--ignore-scripts'],
        {
          cwd: path.dirname(manifestPath),
          env: process.env,
          stdio: 'inherit',
        }
      )
      if (result.status !== 0) {
        const manifest = path.relative(this.repositoryRoot, manifestPath)
        const outcome = result.signal
          ? `signal ${result.signal}`
          : `exit code ${String(result.status)}`
        throw new Error(`bun update failed for ${manifest} with ${outcome}.`)
      }
      await this.assertManifestSourcesUnchanged(manifests)
    }
  }

  async assertManifestSourcesUnchanged(manifests) {
    for (const { manifestPath, source } of manifests) {
      const currentSource = await readFile(manifestPath, 'utf8')
      if (currentSource !== source) {
        throw new Error(
          `bun update changed ${path.relative(this.repositoryRoot, manifestPath)}; only bun.lock may change.`
        )
      }
    }
  }

  async validateLockfile(requirements) {
    const lockfilePath = path.join(this.repositoryRoot, 'bun.lock')
    const lockfile = this.parseLockfile(await readFile(lockfilePath, 'utf8'))

    for (const requirement of requirements) {
      this.validateWorkspaceRequirement(lockfile, requirement)
      this.validatePackageResolution(lockfile, requirement)
    }
  }

  validateWorkspaceRequirement(lockfile, requirement) {
    const lockedRange =
      lockfile.workspaces?.[requirement.workspaceKey]?.[requirement.field]?.[
        requirement.packageName
      ]
    if (lockedRange !== requirement.range) {
      throw new Error(
        `${this.formatRequirement(requirement)} is recorded as ${String(lockedRange)} in bun.lock instead of ${requirement.range}.`
      )
    }
  }

  validatePackageResolution(lockfile, requirement) {
    const resolution = lockfile.packages?.[requirement.packageName]
    const resolvedIdentity = resolution?.[0]
    const registryUrl = resolution?.[1]
    const identityPrefix = `${requirement.packageName}@`

    if (
      typeof resolvedIdentity !== 'string' ||
      !resolvedIdentity.startsWith(identityPrefix)
    ) {
      throw new Error(
        `${this.formatRequirement(requirement)} has no canonical package resolution in bun.lock.`
      )
    }

    const resolvedVersion = resolvedIdentity.slice(identityPrefix.length)
    if (!this.satisfiesRange(resolvedVersion, requirement.range)) {
      throw new Error(
        `${this.formatRequirement(requirement)} resolves to ${resolvedVersion}, which does not satisfy ${requirement.range}.`
      )
    }
    this.validateRegistryUrl(requirement, resolvedVersion, registryUrl)
  }

  validateRegistryUrl(requirement, resolvedVersion, registryUrl) {
    if (typeof registryUrl !== 'string') {
      throw new Error(
        `${this.formatRequirement(requirement)} has no registry URL in bun.lock.`
      )
    }

    let parsedUrl
    try {
      parsedUrl = new URL(registryUrl)
    } catch {
      throw new Error(
        `${this.formatRequirement(requirement)} has an invalid registry URL in bun.lock.`
      )
    }

    const expectedPathPrefix =
      `/download/${requirement.packageName}/${resolvedVersion}/`
    if (
      parsedUrl.protocol !== 'https:' ||
      parsedUrl.hostname !== GitHubPackagesHost ||
      !parsedUrl.pathname.startsWith(expectedPathPrefix) ||
      parsedUrl.pathname.length === expectedPathPrefix.length
    ) {
      throw new Error(
        `${this.formatRequirement(requirement)} must resolve from https://${GitHubPackagesHost}${expectedPathPrefix}...`
      )
    }
  }

  formatRequirement(requirement) {
    const manifest = path.relative(
      this.repositoryRoot,
      requirement.manifestPath
    )
    return `${manifest}#${requirement.field}.${requirement.packageName}`
  }
}

export function createBunPrivatePackageLockRefresher(repositoryRoot) {
  const bunRuntime = Reflect.get(globalThis, 'Bun')
  if (
    typeof bunRuntime?.JSONC?.parse !== 'function' ||
    typeof bunRuntime?.semver?.satisfies !== 'function'
  ) {
    throw new Error('This script requires Bun.JSONC and Bun.semver.')
  }
  return new PrivatePackageLockRefresher({
    repositoryRoot,
    parseLockfile: (source) => bunRuntime.JSONC.parse(source),
    satisfiesRange: (version, range) =>
      bunRuntime.semver.satisfies(version, range),
  })
}

function readCommandOptions() {
  const arguments_ = process.argv.slice(2)
  const unexpectedArguments = arguments_.filter(
    (argument) => !SupportedArguments.has(argument)
  )
  if (unexpectedArguments.length > 0) {
    throw new Error(`Unsupported arguments: ${unexpectedArguments.join(', ')}`)
  }
  return { validateOnly: arguments_.includes('--validate-only') }
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  const repositoryRoot = path.resolve(path.dirname(currentFile), '../..')
  const refresher = createBunPrivatePackageLockRefresher(repositoryRoot)
  const result = await refresher.run(readCommandOptions())
  console.info(
    `Private package lock is valid for ${result.packageNames.length} package(s) and ${result.requirementCount} manifest requirement(s).`
  )
}
