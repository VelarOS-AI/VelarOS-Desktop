import { randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, opendir, readFile, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { Readable, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import type { SkillRegistryApi } from '@velaros-ai/capabilities/skills'
import { SkillLimits, type SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { isObject, readErrnoCode } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'
import JSZip from 'jszip'
import { z } from 'zod'

import {
  FeatureArchiveLimits,
  FeatureDefinitionSchema,
  isPortableFeaturePath,
} from '../../domain/rules/FeatureRules'
import { sha256Hex } from '../../utils/storage'
import { readFeatureDefinition } from './FeatureDefinitionFile'
import { skillFolders } from './SkillDocuments'

const DevelopmentSkill = '@velaros-ai/skill-feature-development'
const ReferenceFormat = 'velaros-feature-reference/v1'
const Reference = z.strictObject({
  format: z.literal(ReferenceFormat),
  source: z.enum(['builtin', 'official']),
  id: FeatureDefinitionSchema.shape.id,
})
type PlatformSource = z.infer<typeof Reference>['source']

/** 引用只让功能中心定位本机目录项。安装、启用及授权仍由接收方明确选择。 */
export function checkFeatureShareReference(value: unknown): void {
  if (!isObject(value) || !('format' in value) || value.format !== ReferenceFormat) return
  const { source, id } = Reference.parse(value)
  throw new AppError(
    'UNAVAILABLE',
    'Select this platform Feature in the local Feature center',
    undefined,
    {
      featureReference: { source, id },
    }
  )
}

// JSZip 写经典 ZIP。0xffff 是 ZIP64 的占位计数，不能作为普通条目数写出。
const MaximumEntries = Math.min(FeatureArchiveLimits.files, 0xfffe)
const ZipOptions = { createFolders: false, date: new Date('2000-01-01T00:00:00Z') }
const DeveloperResources = new Set(['SKILL.md', 'assets', 'references', 'scripts', 'agents'])
const SourceList = '.velaros-feature-source-files'
const SourceKeyLength = 64
// 仅遍历安装包目录。索引、偏好、授权、账号、业务存储和 npm 环境均由各自的宿主目录持有。
const LocalDirectories = new Set([
  'node_modules',
  '__macosx',
  '__pycache__',
  'npm-cache',
  '_cacache',
  '.velaros',
  '.git',
  '.npm',
  '.cache',
  '.local',
  '.ssh',
  '.aws',
  '.azure',
  '.gnupg',
  '.kube',
  '.docker',
  '.pnpm-store',
  '.bun',
])
const PackageMetadata = new Set(['feature-import.json', 'receipt.json'])
const PrivateFiles = new Set(['credentials.json', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa'])
// 保留项目自己的隐藏资源、源码和测试样例。只从 Agent 配置目录中选择其公开 Skill 子树。
function shareableEntry(folder: string, name: string): boolean {
  if (folder === '.agents' || folder === '.claude')
    return skillFolders.includes(`${folder}/${name}`)
  const lower = name.toLowerCase()
  if (
    LocalDirectories.has(lower) ||
    PrivateFiles.has(lower) ||
    (!folder && PackageMetadata.has(lower))
  )
    return false
  if (folder === '.config' && ['gcloud', 'gh', 'configstore'].includes(lower)) return false
  return (
    ![
      SourceList,
      '.npmrc',
      '.netrc',
      '_netrc',
      '.git-credentials',
      '.pypirc',
      '.ds_store',
    ].includes(lower) && !/^\.env(?:$|\.(?!(?:example|sample|template)$))/u.test(lower)
  )
}

// 只登记依赖安装前的来源。每个相对路径固定 65 字节，十万项仍在 6.5 MB 内。
export async function recordFeatureSourceFiles(
  directory: string,
  signal: AbortSignal
): Promise<void> {
  const keys: string[] = []
  async function visit(prefix: string) {
    for await (const entry of await opendir(join(directory, prefix))) {
      signal.throwIfAborted()
      if (!shareableEntry(prefix, entry.name)) continue
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      keys.push(sha256Hex(path))
      if (keys.length > SkillLimits.files)
        throw new AppError('LIMIT', 'Feature has too many source files')
      if (entry.isDirectory()) await visit(path)
    }
  }
  await visit('')
  await writeFileAtomically(join(directory, SourceList), keys.join('\n'), { mode: 0o600, signal })
}

async function readSourceFiles(root: string): Promise<Set<string> | undefined> {
  const path = join(root, SourceList)
  const info = await lstat(path).catch((error: unknown) => {
    if (readErrnoCode(error) !== 'ENOENT') throw error
  })
  if (!info) return
  if (!info.isFile() || info.nlink !== 1 || info.size > (SourceKeyLength + 1) * SkillLimits.files)
    throw new AppError('VALIDATION', 'Invalid installed Feature source file list')
  const keys = (await readFile(path, 'utf8')).split('\n')
  if (keys.some((key) => !/^[a-f0-9]{64}$/u.test(key)))
    throw new AppError('VALIDATION', 'Invalid installed Feature source file list')
  return new Set(keys)
}

interface PackageFile {
  readonly root: string
  readonly path: string
  readonly info: Stats
}

// 输入流被 ZIP 轮到时才打开文件。先比较实际句柄的身份，再读取，并限制到已盘点的长度。
async function* fileContents(file: PackageFile, signal: AbortSignal) {
  signal.throwIfAborted()
  const path = join(file.root, file.path)
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  )
  try {
    const info = await handle.stat()
    if (
      !info.isFile() ||
      info.nlink > 1 ||
      info.dev !== file.info.dev ||
      info.ino !== file.info.ino ||
      info.size !== file.info.size ||
      (await realpath(path)) !== path
    )
      throw new AppError('CONFLICT', 'Feature resource changed during export')
    const stream = handle.createReadStream({ signal })
    let read = 0
    for await (const chunk of stream) {
      read += chunk.length
      if (read > info.size) throw new AppError('CONFLICT', 'Feature resource grew during export')
      yield chunk as Buffer
    }
    if (read !== info.size) throw new AppError('CONFLICT', 'Feature resource changed during export')
  } finally {
    await handle.close()
  }
}

async function addPackage(
  zip: JSZip,
  record: SkillRecord,
  developer: boolean,
  signal: AbortSignal
) {
  if (!(await lstat(record.directory)).isDirectory())
    throw new AppError('PERMISSION', 'Feature export requires a package directory')
  const root = await realpath(record.directory)
  const names = new Set<string>()
  const sources = developer ? undefined : await readSourceFiles(root)
  let total = 0
  async function visit(prefix: string) {
    const folder = join(root, prefix)
    if ((await realpath(folder)) !== folder)
      throw new AppError('PERMISSION', 'Feature export cannot follow directory links')
    for await (const entry of await opendir(folder)) {
      signal.throwIfAborted()
      if (developer && !prefix && !DeveloperResources.has(entry.name)) continue
      if (!shareableEntry(prefix, entry.name)) continue
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (sources && !sources.has(sha256Hex(path))) continue
      const key = path.normalize('NFC').toLowerCase()
      if (!isPortableFeaturePath(path) || Buffer.byteLength(entry.name) > 255 || names.has(key))
        throw new AppError('VALIDATION', 'Feature export contains a nonportable or duplicate path')
      names.add(key)
      if (names.size + (developer ? 2 : 0) > MaximumEntries)
        throw new AppError('LIMIT', 'Feature export contains too many entries')
      const info = await lstat(join(root, path))
      if (info.isDirectory()) {
        zip.file(`${path}/`, null, { ...ZipOptions, dir: true })
        await visit(path)
      } else if (info.isFile() && info.nlink === 1) {
        total += info.size
        if (
          info.size > SkillLimits.fileBytes ||
          total > Math.min(FeatureArchiveLimits.expandedBytes, SkillLimits.totalBytes)
        )
          throw new AppError('LIMIT', 'Feature export exceeds its expanded size limit')
        const data = Readable.from(fileContents({ root, path, info }, signal), {
          objectMode: false,
        })
        zip.file(path, data, {
          ...ZipOptions,
          unixPermissions: info.mode & 0o111 ? 0o100755 : 0o100644,
        })
      } else
        throw new AppError('PERMISSION', 'Feature export cannot include links or special files')
    }
  }
  await visit('')
  const definition = await readFeatureDefinition(record)
  const required = [
    ...(developer ? ['SKILL.md'] : ['feature.json', 'package.json']),
    record.manifest.contribution.instructions,
    ...record.manifest.contribution.capabilities.flatMap((item) => [item.entry, item.contract]),
    ...(definition.author?.contributes?.pages ?? []).map((item) => item.view),
  ]
  for (const path of required)
    if (path && !zip.file(path))
      throw new AppError('PERMISSION', `Feature export excludes a required resource: ${path}`)
  for (const spec of Object.values(record.manifest.dependencies)) {
    if (/^(?:file:|link:|\.{1,2}(?:[/\\]|$)|[~/\\]|[a-z]:[/\\])/iu.test(spec)) {
      const path = decodeURIComponent(spec.replace(/^(?:file|link):/iu, '')).replace(/^\.\//u, '')
      if (!isPortableFeaturePath(path) || (!zip.file(path) && !zip.file(`${path}/package.json`)))
        throw new AppError(
          'PERMISSION',
          'Local npm dependencies must be included in the shared Feature'
        )
    }
  }
}

async function writeZip(zip: JSZip, output: Writable, signal: AbortSignal) {
  const stream = zip.generateNodeStream({
    streamFiles: true,
    compression: 'DEFLATE',
    platform: 'UNIX',
  })
  await pipeline(
    stream,
    async function* (source) {
      let bytes = 0
      for await (const chunk of source) {
        bytes += chunk.length
        if (bytes > FeatureArchiveLimits.archiveBytes)
          throw new AppError('LIMIT', 'Feature export exceeds its compressed size limit')
        yield chunk
      }
    },
    output,
    { signal }
  )
}

interface ExportOptions {
  id: string
  record?: SkillRecord
  platform?: PlatformSource
  registry: SkillRegistryApi
  destination: string
  signal: AbortSignal
}

/** 真实资源只从空授权的固定代次租约读取。同目录临时文件在租约释放并确认未取消后原子发布。 */
export async function writeFeatureArchive({
  id,
  record,
  platform,
  registry,
  destination,
  signal,
}: ExportOptions): Promise<void> {
  signal.throwIfAborted()
  if (!isAbsolute(destination) || extname(destination).toLowerCase() !== '.zip')
    throw new AppError('VALIDATION', 'Choose an absolute ZIP destination')
  const parent = await realpath(dirname(destination))
  const target = join(parent, basename(destination))
  if (record) {
    const inside = relative(await realpath(record.directory), target)
    if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith(`..${sep}`))
      throw new AppError(
        'PERMISSION',
        'The export destination must be outside the installed package'
      )
  }
  const zip = new JSZip()
  if (platform) {
    zip.file(
      'feature.json',
      JSON.stringify({ format: ReferenceFormat, source: platform, id }) + '\n',
      ZipOptions
    )
    zip.file(
      'README.md',
      `# VelarOS Feature\n\n\`${id}\`\n\n在 VelarOS 功能中心导入此 ZIP，然后在本机目录选择安装或启用。\n\nImport this ZIP in the VelarOS Feature center, then choose Install or Enable for the local catalog entry.\n`,
      ZipOptions
    )
  }
  const developer = platform === 'builtin' && id === DevelopmentSkill
  const temp = join(parent, `.feature-export-${randomUUID()}.tmp`)
  const file = await open(temp, 'wx', 0o600)
  const writer = new AbortController()
  const writing = AbortSignal.any([signal, writer.signal])
  try {
    try {
      if (record && (!platform || developer)) {
        const lease = await registry.acquire([
          { name: id, generation: record.generation, grants: [] },
        ])
        try {
          writing.throwIfAborted()
          await addPackage(zip, lease.skills[0]!, developer, writing)
          await writeZip(zip, file.createWriteStream(), writing)
        } finally {
          writer.abort()
          await lease.release()
        }
      } else await writeZip(zip, file.createWriteStream(), writing)
    } finally {
      await file.close()
    }
    signal.throwIfAborted()
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}
