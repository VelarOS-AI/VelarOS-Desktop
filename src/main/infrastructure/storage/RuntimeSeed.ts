import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  access,
  cp,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  unlink,
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { x as extract } from 'tar'
import { z } from 'zod'

import { isNonBlankString, isPlainObject } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

const Digest = z.string().regex(/^[a-f0-9]{64}$/u)
const Version = z.string().regex(/^\d+\.\d+\.\d+$/u)
const Packages = 'node-runtime'
const NpmCli = `${Packages}/node_modules/npm/bin/npm-cli.js`

export function standardNodePackageName(platform = process.platform, arch = process.arch): string {
  if (platform === 'darwin' && arch === 'arm64') return 'node-bin-darwin-arm64'
  return `node-${platform === 'win32' ? 'win' : platform}-${arch}`
}
export const nodeSeedPath = `app.asar.unpacked/node_modules/${standardNodePackageName()}/bin/${process.platform === 'win32' ? 'node.exe' : 'node'}`

// 字段按 canonical JSON 的键顺序声明。版本、相对路径和内容摘要共同标识可复用代次。
const Descriptor = z.strictObject({
  id: Digest,
  node: z.strictObject({ path: z.literal(nodeSeedPath), sourceSha256: Digest, version: Version }),
  npm: z.strictObject({ path: z.literal(NpmCli), version: Version }),
  packages: z.strictObject({ manifestSha256: Digest, path: z.literal(Packages) }),
  schemaVersion: z.literal(1),
  target: z.literal(`${process.platform}-${process.arch}`),
})
export type RuntimeSeed = z.infer<typeof Descriptor>

export function parseRuntimeSeed(input: unknown): RuntimeSeed {
  const seed = Descriptor.parse(input)
  const { id, ...fields } = seed
  if (createHash('sha256').update(JSON.stringify(fields)).digest('hex') !== id)
    throw new AppError('SECURITY', 'Invalid Desktop runtime seed identity')
  return seed
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}
export async function readRuntimeSeed(resources: string): Promise<RuntimeSeed> {
  const file = join(resources, 'runtime-seed.json')
  return parseRuntimeSeed(JSON.parse(await readFile(file, 'utf8')))
}

export async function readPackagedElectronNode(
  resources: string
): Promise<Nullable<{ executable: string; version: string }>> {
  if (process.platform !== 'win32') return null
  const directory = join(resources, 'electron-node')
  const metadata: unknown = await readFile(join(directory, 'runtime.json'), 'utf8').then(
    (content) => JSON.parse(content),
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    }
  )
  if (metadata === null) return null
  const executable = join(directory, 'node.exe')
  if (
    !isPlainObject(metadata) ||
    !isNonBlankString(metadata.node) ||
    !(await lstat(executable)).isFile()
  )
    throw new AppError('SECURITY', 'Invalid embedded Node runtime')
  return { executable, version: metadata.node }
}

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// 目录枚举同时拒绝链接、额外文件和缺失的文件。清单的摘要来自安装介质。
async function verifyGeneration(
  directory: string,
  seed: RuntimeSeed,
  packagesOnly: boolean
): Promise<void> {
  const manifestPath = `${Packages}/manifest.json`
  const file = join(directory, manifestPath)
  if (
    !(await lstat(directory)).isDirectory() ||
    !(await lstat(join(directory, Packages))).isDirectory() ||
    !(await lstat(file)).isFile()
  )
    throw new AppError('SECURITY', 'Invalid Desktop runtime directory')
  const bytes = await readFile(file)
  if (createHash('sha256').update(bytes).digest('hex') !== seed.packages.manifestSha256)
    throw new AppError('SECURITY', 'Invalid Desktop runtime inventory')
  const inventory = z
    .object({
      files: z.record(z.string(), Digest),
      executables: z.array(z.string()),
      installers: z.object({ npm: z.literal(seed.npm.version) }),
    })
    .parse(JSON.parse(bytes.toString('utf8')))
  const expected = new Map(
    Object.entries(inventory.files).map(([name, hash]) => [`${Packages}/${name}`, hash])
  )
  if (!expected.has(seed.npm.path))
    throw new AppError('SECURITY', 'Missing npm in runtime inventory')
  const executables = new Set([...inventory.executables.map((name) => `${Packages}/${name}`)])
  if (!packagesOnly) {
    expected.set(seed.node.path, seed.node.sourceSha256)
    executables.add(seed.node.path)
  }
  async function visit(prefix: string): Promise<void> {
    for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        await visit(name)
        continue
      }
      if (name === manifestPath && entry.isFile()) continue
      const path = join(directory, name)
      if (!entry.isFile() || !expected.has(name) || (await digest(path)) !== expected.get(name))
        throw new AppError('SECURITY', `Invalid Desktop runtime file: ${name}`)
      if (executables.delete(name) && process.platform !== 'win32')
        await access(path, constants.X_OK)
      expected.delete(name)
    }
  }
  await visit('')
  if (expected.size || executables.size)
    throw new AppError('SECURITY', 'Incomplete Desktop runtime seed')
}

/** 只让来自当前介质的描述符认证用户数据中的代次。 */
export async function hasRuntimeSeed(
  directory: string,
  seed: RuntimeSeed,
  packagesOnly = false
): Promise<boolean> {
  try {
    if (!(await lstat(dirname(directory))).isDirectory()) return false
    await verifyGeneration(directory, seed, packagesOnly)
    return true
  } catch (error) {
    if (
      missing(error) ||
      error instanceof AppError ||
      error instanceof z.ZodError ||
      (error as NodeJS.ErrnoException).code === 'EACCES'
    )
      return false
    throw error
  }
}

/** 退役当前代次由 Desktop 核验过的独立 Node，保留其余旧运行资源。 */
export async function retireLegacyRuntimeExecutable(
  directory: string,
  seed: RuntimeSeed
): Promise<void> {
  const executable = join(directory, seed.node.path)
  try {
    if ((await lstat(executable)).isFile() && (await hasRuntimeSeed(directory, seed)))
      await unlink(executable)
  } catch (error) {
    if (!missing(error)) throw error
  }
}

/** 在应用持有数据根独占锁后调用。准备失败不切换到未验证的目录，旧版本可继续使用自己的代次。 */
async function installGeneration(
  resources: string,
  directory: string,
  seed: RuntimeSeed,
  packagesOnly: boolean,
  legacyDirectory?: string
): Promise<boolean> {
  const parent = dirname(directory)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  if (!(await lstat(parent)).isDirectory() || basename(directory) !== seed.id)
    throw new AppError('SECURITY', 'Invalid Desktop runtime seed destination')
  const prefix = `.prepare-${seed.id}-`
  for (const entry of await readdir(parent)) {
    if (entry.startsWith(prefix)) await rm(join(parent, entry), { recursive: true, force: true })
  }
  if (await hasRuntimeSeed(directory, seed, packagesOnly)) return true
  const archive = join(resources, 'runtime-seed.tar.gz')
  let legacyPackages: string | undefined
  try {
    await access(archive)
  } catch (error) {
    if (!missing(error)) throw error
    if (!packagesOnly || !legacyDirectory) return false
    if (
      !(await hasRuntimeSeed(legacyDirectory, seed)) &&
      !(await hasRuntimeSeed(legacyDirectory, seed, true))
    )
      return false
    legacyPackages = join(legacyDirectory, Packages)
  }
  const stage = await mkdtemp(join(parent, prefix))
  const next = join(stage, 'runtime')
  try {
    await mkdir(next)
    let invalid = false
    if (legacyPackages) await cp(legacyPackages, join(next, Packages), { recursive: true })
    else
      await extract({
        file: archive,
        cwd: next,
        strict: true,
        filter(name, entry) {
          const path = name.replace(/\/$/u, '')
          const allowed =
            'type' in entry &&
            (entry.type === 'File' || entry.type === 'Directory') &&
            !/[:\\]/u.test(path) &&
            path.split('/').every((part) => part && part !== '.' && part !== '..') &&
            ((!packagesOnly && path === seed.node.path) ||
              path === Packages ||
              path.startsWith(`${Packages}/`))
          if (!allowed) invalid = true
          return allowed
        },
      })
    if (invalid) throw new AppError('SECURITY', 'Invalid Desktop seed archive member')
    if (!packagesOnly) {
      const binary = join(next, seed.node.path)
      const archived = await lstat(binary).catch((error) => {
        if (missing(error)) return undefined
        throw error
      })
      if (!archived) {
        // 旧 Windows 介质在种子外提供标准 Node；持久化前仍核对字节。
        const source = join(resources, seed.node.path)
        if (!(await lstat(source)).isFile())
          throw new AppError('SECURITY', 'Invalid Desktop seed executable')
        await mkdir(dirname(binary), { recursive: true })
        await copyFile(source, binary, constants.COPYFILE_EXCL)
      }
    }
    await verifyGeneration(next, seed, packagesOnly)
    // 同代次损坏需要替换，先将旧目录移走，在第二次 rename 失败时恢复。
    const old = join(stage, 'previous')
    const replaced = await rename(directory, old).then(
      () => true,
      (error) => {
        if (missing(error)) return false
        throw error
      }
    )
    try {
      await rename(next, directory)
    } catch (error) {
      if (replaced) await rename(old, directory)
      throw error
    }
    return true
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

const preparing = new Map<string, Promise<boolean>>()
export function prepareRuntimeSeed(
  resources: string,
  directory: string,
  seed: RuntimeSeed,
  packagesOnly = false,
  legacyDirectory?: string
): Promise<boolean> {
  const pending = preparing.get(directory)
  if (pending) return pending
  const operation = installGeneration(
    resources,
    directory,
    seed,
    packagesOnly,
    legacyDirectory
  ).finally(() => preparing.delete(directory))
  preparing.set(directory, operation)
  return operation
}
