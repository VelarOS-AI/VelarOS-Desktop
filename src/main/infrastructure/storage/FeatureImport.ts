import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import type { DesktopPluginManifest, FeatureDefinition } from '@velaros/ipc'
import { JSON_SCHEMA, load } from 'js-yaml'
import { z } from 'zod'

import { isEmpty, isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  CodexSkillMetadataSchema,
  FeatureDefinitionSchema,
  isPortableFeaturePath,
} from '../../domain/rules/FeatureRules'
import { PluginManifestSchema } from '../../domain/rules/PluginRules'

import {
  isAuthorManifest,
  readAuthorFeature,
  type InstalledFeatureDefinition,
} from './AuthorFeatureManifest'
import { FeatureArchive } from './FeatureArchive'
import { checkFeatureShareReference, recordFeatureSourceFiles } from './FeatureExport'
import { indexSkillDocuments } from './SkillDocuments'

const OfficialPluginCapabilities: Record<DesktopPluginManifest['runtime'], readonly string[]> = {
  browser: ['velaros:browser', 'velaros:devtools', 'velaros:cdp'],
  computeruse: ['velaros:cua'],
  markitdown: ['velaros:markitdown'],
  office: ['velaros:office'],
}

// 仅物化为 node_modules 子目录的名字受宿主文件名约束。Feature 身份只写入清单。
const NpmPackagePath = z.string().refine(isPortableFeaturePath, 'Invalid portable npm package path')

const RuntimeSchema = z
  .object({
    packages: z.array(NpmPackagePath).default([]),
    modules: z
      .array(z.object({ module: z.string(), entry: z.string(), contract: z.string() }).strict())
      .default([]),
    hostCapabilities: z.array(z.string()).default([]),
    sdkCapabilities: z.array(z.string()).default([]),
  })
  .strict()
const PluginContributionSchema = z.object({
  instructions: z.string().optional(),
  packages: z.array(NpmPackagePath).default([]),
  capabilities: z
    .array(z.object({ module: z.string(), entry: z.string(), contract: z.string() }))
    .default([]),
  hostCapabilities: z.array(z.string()).default([]),
  sdkCapabilities: z.array(z.string()).default([]),
})

const HeaderSchema = z
  .object({ name: z.string().optional(), description: z.string().optional() })
  .passthrough()
const PackageSchema = z
  .object({
    name: z.string(),
    version: z.string(),
    description: z.string().optional(),
    dependencies: z.record(NpmPackagePath, z.string()).optional(),
    agentSkill: z
      .object({ instructions: z.string().optional(), packages: z.array(NpmPackagePath).optional() })
      .passthrough()
      .optional(),
  })
  .passthrough()

/** 只将父目录分量与跨盘绝对路径视为逃逸，双点开头的普通文件名仍在目录内。 */
function isOutsideDirectory(directory: string, target: string): boolean {
  const path = relative(directory, target)
  return path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)
}

// 暂存目录可能尚未创建。沿已存在的祖先解析别名，再检查真实目录边界。
async function stagingPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    const parent = dirname(path)
    if (parent === path || !z.object({ code: z.literal('ENOENT') }).safeParse(error).success)
      throw error
    return join(await stagingPath(parent), basename(path))
  }
}

async function optionalText(path: string): Promise<Nullable<string>> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.size > 1024 * 1024)
      throw new AppError('LIMIT', 'Feature metadata must be a bounded regular file')
    return await readFile(path, 'utf8')
  } catch (error) {
    if (z.object({ code: z.literal('ENOENT') }).safeParse(error).success) return null
    throw error
  }
}

/** 只读、静态转换；相对资源保持原布局，导入不执行脚本或改写来源正文。 */
export class FeatureImport {
  public constructor(private readonly stagingRoot: string) {}

  public async readInstructions(
    directory: string,
    path: LooseOptional<string>
  ): Promise<Nullable<string>> {
    if (!path) return null
    this.checkPath(path)
    const target = await realpath(join(directory, path))
    if (isOutsideDirectory(await realpath(directory), target))
      throw new AppError('PERMISSION', 'Feature instructions escape their package')
    const info = await lstat(target)
    if (!info.isFile() || info.size > 1024 * 1024)
      throw new AppError('LIMIT', 'Feature instructions must be a bounded regular file')
    return readFile(target, 'utf8')
  }

  private async directoryFormat(
    directory: string,
    signal: AbortSignal,
    requested?: 'codex'
  ): Promise<'codex' | undefined> {
    const native = await optionalText(join(directory, 'feature.json'))
    if (native) {
      checkFeatureShareReference(JSON.parse(native))
      if (!requested) return
    }
    const skill = await optionalText(join(directory, 'SKILL.md'))
    if (requested) {
      if (!skill)
        throw new AppError('VALIDATION', 'Select a Codex skill folder containing SKILL.md')
      return requested
    }
    if (await optionalText(join(directory, 'plugin.json'))) return
    const pkg = await optionalText(join(directory, 'package.json'))
    if (pkg && skill && !z.object({ agentSkill: z.object({}) }).safeParse(JSON.parse(pkg)).success)
      return 'codex'
    if (!pkg && !skill && !(await indexSkillDocuments(directory, 'global', signal)).length)
      throw new AppError(
        'VALIDATION',
        'Feature directory requires feature.json, SKILL.md or a runtime package'
      )
  }

  public async prepare(
    path: string,
    signal: AbortSignal,
    format?: 'codex',
    authorRelease?: { id: string; version: string }
  ): Promise<{
    directory: string
    definition: InstalledFeatureDefinition
    release(): Promise<void>
  }> {
    signal.throwIfAborted()
    const selected = resolve(path)
    const manifestFile = basename(selected) === 'feature.json'
    if (manifestFile && !(await lstat(selected)).isFile())
      throw new AppError('VALIDATION', 'Select a regular Feature manifest')
    const source = await realpath(manifestFile ? dirname(selected) : selected)
    const stat = await lstat(source)
    if (stat.isDirectory()) format = await this.directoryFormat(source, signal, format)
    else if (format === 'codex')
      throw new AppError('VALIDATION', 'Select a Codex skill folder containing SKILL.md')
    const archive = stat.isFile() && ['.zip', '.skill'].includes(extname(source).toLowerCase())
    const directory = join(await stagingPath(resolve(this.stagingRoot)), randomUUID())
    if (!isOutsideDirectory(source, directory))
      throw new AppError('VALIDATION', 'Feature staging directory cannot be inside the source')
    await mkdir(directory, { recursive: true })
    const release = async (): Promise<void> => {
      await rm(directory, { recursive: true, force: true })
    }
    try {
      let content = directory
      if (stat.isFile()) {
        if (archive) {
          content = await new FeatureArchive(join(directory, 'unpacked')).unpack(source, signal)
          format = await this.directoryFormat(content, signal)
          if (format === 'codex') {
            const wrapper = join(directory, 'wrapped')
            await mkdir(wrapper)
            await rename(content, join(wrapper, 'codex'))
            content = wrapper
          }
        } else {
          if (extname(source).toLowerCase() !== '.md')
            throw new AppError(
              'VALIDATION',
              'Feature import requires Markdown, ZIP, .skill or a directory'
            )
          this.checkPath(basename(source))
          await cp(source, join(directory, basename(source)))
        }
      } else if (stat.isDirectory()) {
        // Codex 的脚本包、清单及资源按原布局留在子目录，宿主只编译自己的说明入口。
        await cp(source, format === 'codex' ? join(directory, 'codex') : directory, {
          recursive: true,
          filter: async (entry) => {
            signal.throwIfAborted()
            if (['node_modules', '.git'].includes(basename(entry))) return false
            this.checkPath(relative(source, entry).split(sep).join('/'))
            const target = await realpath(entry)
            if (isOutsideDirectory(source, target))
              throw new AppError('PERMISSION', 'Feature resource escapes its source directory')
            return true
          },
          dereference: true,
        })
      } else throw new AppError('VALIDATION', 'Feature source must be a regular file or directory')
      signal.throwIfAborted()
      const definition = await this.convert(
        content,
        source,
        stat.isFile() && !archive,
        signal,
        format
      )
      if (
        authorRelease &&
        (!definition.author ||
          definition.id !== authorRelease.id ||
          definition.version !== authorRelease.version)
      )
        throw new AppError(
          'CONFLICT',
          'Feature archive identity or version differs from its release'
        )
      await writeFile(
        join(content, 'feature.json'),
        JSON.stringify(definition.author ?? definition)
      )
      await recordFeatureSourceFiles(content, signal)
      await writeFile(
        join(content, 'feature-import.json'),
        JSON.stringify(
          authorRelease
            ? {
                source: `catalog:${authorRelease.id}`,
                catalogId: authorRelease.id,
                format: definition.source,
              }
            : { source, format: definition.source }
        )
      )
      return {
        directory: content,
        definition: authorRelease
          ? { ...definition, distributionId: authorRelease.id }
          : definition,
        release,
      }
    } catch (error) {
      try {
        await release()
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Feature import and staging cleanup failed')
      }
      throw error
    }
  }

  /** 官方归档已由 PluginStore 独占并核验；直接编译其暂存内容，避免再复制一份解释器。 */
  public async prepareDistribution(directory: string, expectedId: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const text = await optionalText(join(directory, 'plugin.json'))
    if (!text) throw new AppError('VALIDATION', 'Official Feature has no package manifest')
    const definition = await this.convertPlugin(directory, text)
    if (definition.distributionId !== expectedId)
      throw new AppError('CONFLICT', 'Distribution identity changed')
    await writeFile(join(directory, 'feature.json'), JSON.stringify(definition))
    // 归档目录由调用方持有，在安装回执返回后释放。
    return { definition, directory, release: async () => {} }
  }

  private async convert(
    directory: string,
    source: string,
    singleFile: boolean,
    signal: AbortSignal,
    format?: 'codex'
  ): Promise<InstalledFeatureDefinition> {
    const native = await optionalText(join(directory, 'feature.json'))
    const plugin = await optionalText(join(directory, 'plugin.json'))
    if (!native && plugin) return this.convertPlugin(directory, plugin)
    const packageText = await optionalText(join(directory, 'package.json'))
    const pkg = isPresent(packageText) ? PackageSchema.parse(JSON.parse(packageText)) : null
    if (native) {
      const value: unknown = JSON.parse(native)
      checkFeatureShareReference(value)
      const parsed = isAuthorManifest(value) ? await readAuthorFeature(directory, value) : undefined
      const { runtime, ...definition } = parsed
        ? {
            ...parsed,
            runtime: RuntimeSchema.parse(parsed.author?.runtime ?? {}),
          }
        : FeatureDefinitionSchema.safeExtend({ runtime: RuntimeSchema.optional() }).parse(value)
      this.checkPath(definition.instructions)
      if (pkg && pkg.name !== definition.id)
        throw new AppError('VALIDATION', 'Feature id must match its runtime package name')
      const compiled = runtime
        ? {
            ...pkg,
            name: definition.id,
            version: definition.version,
            agentSkill: {
              ...(parsed ? {} : pkg?.agentSkill),
              packages: runtime.packages,
              capabilities: runtime.modules,
              hostCapabilities: runtime.hostCapabilities,
              sdkCapabilities: runtime.sdkCapabilities,
            },
          }
        : pkg
      await this.writePackage(directory, definition, compiled)
      return definition
    }
    const instructions =
      format === 'codex'
        ? 'codex/SKILL.md'
        : (pkg?.agentSkill?.instructions ?? (singleFile ? basename(source) : 'SKILL.md'))
    this.checkPath(instructions)
    const markdown = await optionalText(join(directory, instructions))
    if (!markdown && !pkg && !singleFile) {
      const documents = await indexSkillDocuments(directory, 'global', signal)
      if (documents.length) {
        const id = 'import-' + createHash('sha256').update(source).digest('hex').slice(0, 24)
        const definition = FeatureDefinitionSchema.parse({
          schemaVersion: 1,
          id,
          name: basename(source, extname(source)),
          description: documents
            .map((item) => item.name)
            .join(' · ')
            .slice(0, 4096),
          version: '0.0.0',
          source: 'markdown',
          instructions: 'FEATURE-SKILLS.md',
        })
        await writeFile(
          join(directory, 'FEATURE-SKILLS.md'),
          documents.map((item) => '- ' + item.name + ' (' + item.path + ')').join('\n'),
          { flag: 'wx' }
        )
        await this.writePackage(directory, definition, null)
        return definition
      }
    }
    if (!markdown && !pkg?.agentSkill)
      throw new AppError(
        'VALIDATION',
        'Feature directory requires feature.json, SKILL.md or an agentSkill package'
      )
    const header = markdown?.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u)?.[1]
    const fields = HeaderSchema.parse(header ? load(header, { schema: JSON_SCHEMA }) : {})
    const codexText = await optionalText(
      join(directory, format === 'codex' ? 'codex' : '', 'agents', 'openai.yaml')
    )
    const codex = codexText ? CodexSkillMetadataSchema.parse(load(codexText)) : null
    const name = fields.name ?? basename(source, singleFile ? extname(source) : undefined)
    const fallbackId = `import-${createHash('sha256').update(source).digest('hex').slice(0, 24)}`
    const candidate = pkg?.name ?? fields.name ?? fallbackId
    const id = FeatureDefinitionSchema.shape.id.safeParse(candidate).success
      ? candidate
      : fallbackId
    const definition = FeatureDefinitionSchema.parse({
      schemaVersion: 1,
      id,
      name: codex?.interface?.display_name ?? name,
      description:
        codex?.interface?.short_description ??
        fields.description ??
        pkg?.description ??
        markdown?.split(/\r?\n/u).find((line) => line.trim()) ??
        name,
      version: pkg?.version ?? '0.0.0',
      prompt: codex?.interface?.default_prompt ?? '',
      instructions: markdown ? instructions : undefined,
      source: format || codex ? 'codex' : pkg ? 'native' : 'markdown',
      toolDependencies: codex?.dependencies?.tools?.map((tool) => JSON.stringify(tool)) ?? [],
      diagnostics: codex?.dependencies?.tools?.length
        ? ['Codex tool dependencies require matching configured host tools.']
        : [],
    })
    await this.writePackage(directory, definition, pkg)
    return definition
  }

  private async convertPlugin(directory: string, source: string): Promise<FeatureDefinition> {
    const plugin = PluginManifestSchema.parse(JSON.parse(source))
    const dependencies: Record<string, string> = {}
    const packages: string[] = []
    const capabilities: Array<{ module: string; entry: string; contract: string }> = []
    const hostCapabilities = new Set<string>()
    const sdkCapabilities = new Set<string>()
    const instructions: string[] = []
    let id = plugin.id
    for (const [index, path] of plugin.skills.entries()) {
      this.checkPath(path)
      const pkg = PackageSchema.parse(
        JSON.parse(await readFile(join(directory, path, 'package.json'), 'utf8'))
      )
      if (index === 0) {
        id = pkg.name
        if (id !== `@velaros-ai/skill-${plugin.id}` || plugin.id !== plugin.runtime)
          throw new AppError(
            'CONFLICT',
            'Official Feature identity differs from the runtime package'
          )
      }
      const contribution = PluginContributionSchema.parse(pkg.agentSkill)
      if (
        contribution.hostCapabilities.some(
          (name) => !OfficialPluginCapabilities[plugin.runtime].includes(name)
        ) ||
        !isEmpty(contribution.sdkCapabilities)
      )
        throw new AppError(
          'VALIDATION',
          'Plugin host capability does not match its runtime contract'
        )
      for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
        const normalized = version.startsWith('file:')
          ? `file:./${path}/${version.slice(5)}`
          : version
        if (dependencies[name] && dependencies[name] !== normalized)
          throw new AppError('CONFLICT', 'Feature contains conflicting dependency versions')
        dependencies[name] = normalized
      }
      if (contribution.packages.includes(pkg.name)) dependencies[pkg.name] = `file:./${path}`
      packages.push(...contribution.packages)
      capabilities.push(
        ...contribution.capabilities.map((item) => ({
          ...item,
          entry: `${path}/${item.entry}`,
          contract: `${path}/${item.contract}`,
        }))
      )
      for (const name of contribution.hostCapabilities) hostCapabilities.add(name)
      for (const name of contribution.sdkCapabilities) sdkCapabilities.add(name)
      if (contribution.instructions) {
        this.checkPath(contribution.instructions)
        instructions.push(`${path}/${contribution.instructions}`)
      }
    }
    const entry = instructions.length === 1 ? instructions[0] : 'FEATURE-SKILLS.md'
    if (instructions.length !== 1)
      await writeFile(
        join(directory, entry!),
        instructions.map((path) => `- [操作说明](${path})`).join('\n') || plugin.description
      )
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({
        name: id,
        version: plugin.version,
        description: plugin.description,
        dependencies,
        agentSkill: {
          instructions: entry,
          packages: [...new Set(packages)],
          capabilities,
          hostCapabilities: [...hostCapabilities],
          sdkCapabilities: [...sdkCapabilities],
        },
      })
    )
    return FeatureDefinitionSchema.parse({
      schemaVersion: 1,
      id,
      name: plugin.name,
      category: plugin.category ?? 'tool',
      description: plugin.description,
      defaultLocale: plugin.defaultLocale,
      translations: plugin.translations,
      version: plugin.version,
      instructions: entry,
      source: 'native',
      distributionId: plugin.id,
      permissions: plugin.permissions,
    })
  }

  private checkPath(path: LooseOptional<string>): void {
    if (path && !isPortableFeaturePath(path))
      throw new AppError('PERMISSION', 'Feature files require a portable path inside the package')
  }

  private async writePackage(
    directory: string,
    definition: InstalledFeatureDefinition,
    pkg: Nullable<z.infer<typeof PackageSchema>>
  ): Promise<void> {
    const fallback =
      !definition.instructions && (!!definition.author || !pkg?.agentSkill || !!definition.prompt)
    if (fallback) {
      await writeFile(join(directory, 'FEATURE.md'), definition.prompt || definition.description)
    }
    const manifest = {
      ...pkg,
      name: definition.id,
      version: definition.version,
      description: definition.description,
      agentSkill: {
        ...pkg?.agentSkill,
        instructions:
          definition.instructions ??
          pkg?.agentSkill?.instructions ??
          (fallback ? 'FEATURE.md' : undefined),
      },
    }
    await writeFile(join(directory, 'package.json'), JSON.stringify(manifest))
  }
}
