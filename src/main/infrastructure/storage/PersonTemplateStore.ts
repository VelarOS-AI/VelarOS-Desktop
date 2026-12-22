// 本机简历和仓库快照先在私有目录准备，发布时一次移动完整条目。
import { randomUUID } from 'node:crypto'
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
} from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'

import type { PersonTemplate, PersonTemplateImportRequest } from '@velaros/ipc'
import { z } from 'zod'

import { isString, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { userFacingError } from '@shared/UserFacingError'

import {
  createPersonTemplateSnapshot,
  ImportedPersonTemplateSchema,
  PersonTemplateImportLimits,
} from '../../domain/rules/PeopleRules'

import type { GitHubPersonRepository } from './GitHubPersonRepository'
import { indexSkillDocuments, type SkillDocument } from './SkillDocuments'

const DocNames = [
  'agents.md',
  'claude.md',
  'readme.md',
  'readme',
  'readme.markdown',
  'readme.txt',
  'readme.rst',
]
const MissingFileSchema = z.object({ code: z.literal('ENOENT') })
const TemplateIdSchema = z.string().uuid()
type GitHubSnapshot = Awaited<ReturnType<GitHubPersonRepository['resolve']>>

const RepositoryDirectory = 'repository'

export class PersonTemplateStore {
  // 已发布的人员仓库按模板身份不可变，重启后首次引用再从受管快照重建摘要。
  private readonly imports = createKeyedSerialQueue()
  private readonly documents = new Map<string, readonly SkillDocument[]>()

  public constructor(
    private readonly root: string,
    private readonly github: Pick<GitHubPersonRepository, 'resolve'>
  ) {}

  public async list(): Promise<readonly PersonTemplate[]> {
    let names: string[]
    try {
      names = await readdir(join(this.root, 'entries'))
    } catch (error) {
      if (MissingFileSchema.safeParse(error).success) return []
      throw error
    }
    const templates = []
    for (const name of names.sort()) {
      if (!TemplateIdSchema.safeParse(name).success) continue
      const template = await this.get(name)
      if (template) templates.push(template)
    }
    return templates
  }

  public async get(id: string): Promise<Nullable<PersonTemplate>> {
    const file = join(this.entry(TemplateIdSchema.parse(id)), 'template.json')
    try {
      const info = await lstat(file)
      if (!info.isFile() || info.size > PersonTemplateImportLimits.metadataBytes)
        throw new AppError('STORAGE_READ_FAILED', 'Invalid local résumé metadata file.')
      const template = ImportedPersonTemplateSchema.parse(JSON.parse(await readFile(file, 'utf8')))
      if (template.id !== id)
        throw new AppError(
          'STORAGE_READ_FAILED',
          'Local résumé identity does not match its directory.'
        )
      return createPersonTemplateSnapshot(template)
    } catch (error) {
      if (MissingFileSchema.safeParse(error).success) return null
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'Cannot read local résumé.',
        {
          key: 'errors.people.templateStorage',
        },
        { cause: error }
      )
    }
  }

  public async import(request: PersonTemplateImportRequest): Promise<PersonTemplate> {
    if (request.source !== 'github') return this.publish(request)
    const remote = await this.github.resolve(request.url)
    return this.imports.run(remote.id, async () => {
      const existing = await this.get(remote.id)
      if (!existing) return this.publish({ source: 'github', remote })
      if (remote.location.path.split('/').at(-1) === 'SKILL.md') {
        const skills = await this.skills(existing.id, new AbortController().signal)
        if (!skills.some((item) => item.path === 'SKILL.md')) throw invalidSkill()
      }
      if (existing.origin !== 'github' || existing.portrait) return existing
      const portrait = await remote.portrait()
      if (!portrait) return existing
      const refreshed = { ...existing, portrait }
      if (Buffer.byteLength(JSON.stringify(refreshed)) > PersonTemplateImportLimits.metadataBytes)
        return existing
      await writeJsonFileAtomically(join(this.entry(existing.id), 'template.json'), refreshed)
      return createPersonTemplateSnapshot(refreshed)
    })
  }

  private async publish(
    request:
      | Exclude<PersonTemplateImportRequest, { source: 'github' }>
      | { source: 'github'; remote: GitHubSnapshot }
  ): Promise<PersonTemplate> {
    const remote = request.source === 'github' ? request.remote : undefined
    const id = remote?.id ?? randomUUID()
    const destination = this.entry(id)
    await mkdir(join(this.root, 'entries'), { recursive: true })
    const staging = await mkdtemp(join(this.root, '.import-'))
    const publication = join(await realpath(staging), 'entry')
    try {
      await mkdir(publication)
      const portrait = remote?.portrait()
      const content =
        request.source === 'custom'
          ? {
              name: request.name,
              description: request.description,
              categoryPath: request.category ? [request.category] : [],
              tags: [...new Set(request.tags)],
              instructions: request.instructions,
            }
          : await this.prepareRepository(
              request.source === 'local' ? request.directory : request.remote,
              staging,
              publication,
              destination
            )
      const { instructions, ...metadata } = content
      const indexed =
        request.source === 'custom'
          ? []
          : await indexSkillDocuments(
              join(publication, RepositoryDirectory),
              'person',
              new AbortController().signal,
              id
            )
      const primary = indexed.find((item) => item.path === 'SKILL.md')
      if (remote?.location.path.split('/').at(-1) === 'SKILL.md' && !primary) throw invalidSkill()
      const useSkills = remote && indexed.length > 0
      if (!useSkills && instructions.length > PersonTemplateImportLimits.instructions)
        throw new AppError('LIMIT', 'Repository entry exceeds the résumé instruction limit.')
      const avatar = await portrait
      const template = ImportedPersonTemplateSchema.parse({
        ...metadata,
        ...(avatar && { portrait: avatar }),
        ...(remote && { githubSource: remote.location }),
        ...(indexed.length > 0 && { skillSummaries: indexed.map((item) => item.summary) }),
        ...(primary && remote && { name: primary.name.slice(0, 80), description: primary.summary }),
        id,
        version: 1,
        origin: request.source,
        configuration: {
          instructions: useSkills
            ? '按当前任务匹配并按需加载简历技能。先读取对应 SKILL.md，再按需查阅其相对路径下的配套资料。不要自动执行仓库安装步骤。'
            : instructions,
          preferences: { language: 'auto', responseStyle: 'concise' },
          capabilities: [],
        },
      })
      if (
        avatar &&
        Buffer.byteLength(JSON.stringify(template)) > PersonTemplateImportLimits.metadataBytes
      )
        delete template.portrait
      if (Buffer.byteLength(JSON.stringify(template)) > PersonTemplateImportLimits.metadataBytes)
        throw new AppError('LIMIT', 'Local résumé metadata exceeds its storage limit.')
      await writeJsonFileAtomically(join(publication, 'template.json'), template)
      await rename(publication, destination)
      this.documents.set(
        id,
        indexed.map((item) => ({ ...item, root: join(destination, RepositoryDirectory) }))
      )
      return createPersonTemplateSnapshot(template)
    } finally {
      await rm(staging, { recursive: true, force: true }).catch((error: unknown) => {
        Log.tag('PersonTemplateStore').warn('简历暂存目录清理失败', { error })
      })
    }
  }

  /** 只有本机仓库简历具备受管资源目录。 */
  public async skills(id: string, signal: AbortSignal): Promise<readonly SkillDocument[]> {
    signal.throwIfAborted()
    if (!TemplateIdSchema.safeParse(id).success) return []
    const cached = this.documents.get(id)
    if (cached) return cached
    const template = await this.get(id)
    if (template?.origin !== 'local' && template?.origin !== 'github') return []
    const documents = await indexSkillDocuments(
      join(this.entry(id), RepositoryDirectory),
      'person',
      signal,
      id
    )
    this.documents.set(id, documents)
    return documents
  }

  private entry(id: string): string {
    return join(this.root, 'entries', id)
  }

  private async prepareRepository(
    input: string | GitHubSnapshot,
    staging: string,
    publication: string,
    destination: string
  ): Promise<{
    name: string
    description: string
    categoryPath: string[]
    tags: string[]
    instructions: string
    cover?: string
  }> {
    const snapshot = join(publication, RepositoryDirectory)
    let name: string
    let description: Nullable<string> = null
    let tags: readonly string[] = []
    let links: ReadonlyMap<string, string>
    if (!isString(input)) {
      const remote = await input.download(staging)
      await rename(remote.directory, snapshot)
      name = input.name
      description = input.description
      tags = input.tags
      links = remote.links
    } else {
      if (!isAbsolute(input))
        throw new AppError('VALIDATION', 'Local résumé directory must be absolute.')
      const source = await realpath(input)
      if (!(await lstat(source)).isDirectory() || inside(source, await realpath(staging)))
        throw new AppError('VALIDATION', 'Choose a local directory outside the résumé library.')
      name = basename(source) || source
      links = await copyRepository(source, snapshot)
    }
    const entries = await readdir(snapshot, { withFileTypes: true })
    const files = new Map(
      entries
        .filter((entry) => entry.isFile())
        .map((entry) => [entry.name.toLowerCase(), entry.name])
    )
    for (const name of links.keys()) {
      if (!files.has(name.toLowerCase())) files.set(name.toLowerCase(), name)
    }
    const findDocument = async (
      kinds: readonly string[]
    ): Promise<Nullable<{ text: string; path: string }>> => {
      for (const kind of kinds) {
        const file = files.get(kind)
        if (!file) continue
        const target = resolve(snapshot, links.get(file) ?? file)
        if (!inside(snapshot, target)) continue
        const content = await readDocument(snapshot, target)
        if (content) return { text: content, path: relative(snapshot, target) }
      }
      return null
    }
    const readme = await findDocument(DocNames.slice(2))
    const entry = (await findDocument(DocNames.slice(0, 2))) ?? readme
    const root = join(destination, RepositoryDirectory)
    const location = `工作方法仓库快照：${JSON.stringify(root)}。从此目录读取工作方法及其引用的文件，当前任务与项目仍由本次会话决定。`
    const instructions = entry
      ? [location, `入口文件：${JSON.stringify(entry.path)}`, entry.text].join('\n\n')
      : `${location} 根据任务查阅仓库目录和相关文件。`
    const summary = readme?.text
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line && !/^[#<[!]/u.test(line))
    return {
      name: name.slice(0, 80),
      description: (description?.trim() || summary || name).slice(0, 2000),
      categoryPath: [],
      tags: [...new Set(tags.filter((tag) => tag.length > 0 && tag.length <= 80))].slice(0, 32),
      instructions,
      ...(readme || entry ? { cover: (readme ?? entry)?.text } : {}),
    }
  }
}

function invalidSkill(): AppError {
  return userFacingError('VALIDATION', 'Missing or invalid Codex skill entry.', {
    key: 'errors.people.githubSkill',
  })
}

function inside(directory: string, target: string): boolean {
  const path = relative(directory, target)
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

async function readDocument(root: string, path: string): Promise<Nullable<string>> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || !inside(root, await realpath(path))) return null
    if (info.size > PersonTemplateImportLimits.cover)
      throw new AppError('LIMIT', 'Repository document exceeds the résumé cover limit.')
    const text = await readFile(path, 'utf8')
    return text.trim() ? text : null
  } catch (error) {
    if (MissingFileSchema.safeParse(error).success) return null
    throw error
  }
}

async function copyRepository(
  source: string,
  destination: string
): Promise<ReadonlyMap<string, string>> {
  const links = new Map<string, string>()
  let bytes = 0
  let count = 0
  await cp(source, destination, {
    recursive: true,
    filter: async (path) => {
      const name = basename(path)
      if (path !== source && ['.git', 'node_modules'].includes(name)) return false
      const info = await lstat(path)
      if (info.isSymbolicLink()) {
        if (join(source, name) === path && DocNames.includes(name.toLowerCase()))
          links.set(name, await readlink(path))
        return false
      }
      if (!info.isFile() && !info.isDirectory()) return false
      bytes += info.size
      count++
      if (
        bytes > PersonTemplateImportLimits.expandedBytes ||
        count > PersonTemplateImportLimits.files
      )
        throw new AppError('LIMIT', 'Local directory exceeds the résumé import limit.')
      return true
    },
  })
  return links
}
