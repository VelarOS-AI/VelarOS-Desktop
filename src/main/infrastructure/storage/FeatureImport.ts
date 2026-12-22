import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import type { FeatureDefinition } from '@velaros/ipc'
import { JSON_SCHEMA, load } from 'js-yaml'
import { z } from 'zod'

import { isEmpty, isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { CodexSkillMetadataSchema, FeatureDefinitionSchema } from '../../domain/rules/FeatureRules'
import { PluginManifestSchema } from '../../domain/rules/PluginRules'

import { FeatureArchive } from './FeatureArchive'
import { indexSkillDocuments } from './SkillDocuments'

const RuntimeSchema = z
  .object({
    packages: z.array(z.string()).default([]),
    modules: z
      .array(z.object({ module: z.string(), entry: z.string(), contract: z.string() }).strict())
      .default([]),
    hostCapabilities: z.array(z.string()).default([]),
    sdkCapabilities: z.array(z.string()).default([]),
  })
  .strict()
const PluginContributionSchema = z.object({
  instructions: z.string().optional(),
  packages: z.array(z.string()).default([]),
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
    agentSkill: z.object({ instructions: z.string().optional() }).passthrough().optional(),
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

  public async prepare(
    path: string,
    signal: AbortSignal,
    format?: 'codex'
  ): Promise<{
    directory: string
    definition: FeatureDefinition
    release(): Promise<void>
  }> {
    signal.throwIfAborted()
    const source = await realpath(resolve(path))
    const stat = await lstat(source)
    if (
      format === 'codex' &&
      (!stat.isDirectory() || !(await optionalText(join(source, 'SKILL.md'))))
    )
      throw new AppError('VALIDATION', 'Select a Codex skill folder containing SKILL.md')
    const archive = stat.isFile() && ['.zip', '.skill'].includes(extname(source).toLowerCase())
    if (
      !format &&
      stat.isDirectory() &&
      !(await optionalText(join(source, 'feature.json'))) &&
      !(await optionalText(join(source, 'plugin.json'))) &&
      !(await optionalText(join(source, 'package.json'))) &&
      !(await optionalText(join(source, 'SKILL.md'))) &&
      !(await indexSkillDocuments(source, 'global', signal)).length
    )
      throw new AppError(
        'VALIDATION',
        'Feature directory requires feature.json, SKILL.md or a runtime package'
      )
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
        if (archive)
          content = await new FeatureArchive(join(directory, 'unpacked')).unpack(source, signal)
        else {
          if (extname(source).toLowerCase() !== '.md')
            throw new AppError(
              'VALIDATION',
              'Feature import requires Markdown, ZIP, .skill or a directory'
            )
          await cp(source, join(directory, basename(source)))
        }
      } else if (stat.isDirectory()) {
        // Codex 的脚本包、清单及资源按原布局留在子目录，宿主只编译自己的说明入口。
        await cp(source, format === 'codex' ? join(directory, 'codex') : directory, {
          recursive: true,
          filter: async (entry) => {
            signal.throwIfAborted()
            if (['node_modules', '.git'].includes(basename(entry))) return false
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
      await writeFile(join(content, 'feature.json'), JSON.stringify(definition))
      await writeFile(
        join(content, 'feature-import.json'),
        JSON.stringify({ source, format: definition.source })
      )
      return { directory: content, definition, release }
    } catch (error) {
      try {
        await release()
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Feature import and staging cleanup failed')
      }
      throw error
    }
  }

  private async convert(
    directory: string,
    source: string,
    singleFile: boolean,
    signal: AbortSignal,
    format?: 'codex'
  ): Promise<FeatureDefinition> {
    const native = await optionalText(join(directory, 'feature.json'))
    const plugin = await optionalText(join(directory, 'plugin.json'))
    if (!native && plugin) return this.convertPlugin(directory, plugin)
    const packageText = await optionalText(join(directory, 'package.json'))
    const pkg = isPresent(packageText) ? PackageSchema.parse(JSON.parse(packageText)) : null
    if (native) {
      const { runtime, ...definition } = FeatureDefinitionSchema.extend({
        runtime: RuntimeSchema.optional(),
      }).parse(JSON.parse(native))
      this.checkPath(definition.instructions)
      if (pkg && pkg.name !== definition.id)
        throw new AppError('VALIDATION', 'Feature id must match its runtime package name')
      const compiled = runtime
        ? {
            ...pkg,
            name: definition.id,
            version: definition.version,
            agentSkill: {
              ...pkg?.agentSkill,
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
      if (index === 0) id = pkg.name
      const contribution = PluginContributionSchema.parse(pkg.agentSkill)
      if (
        contribution.hostCapabilities.some((name) => name !== 'velaros:markitdown') ||
        !isEmpty(contribution.sdkCapabilities)
      )
        throw new AppError(
          'VALIDATION',
          'Plugin host capability does not match its runtime contract'
        )
      const deps = z.record(z.string(), z.string()).parse(pkg.dependencies ?? {})
      for (const [name, version] of Object.entries(deps)) {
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
      description: plugin.description,
      version: plugin.version,
      instructions: entry,
      source: 'native',
      distributionId: plugin.id,
      permissions: plugin.permissions,
    })
  }

  private checkPath(path: LooseOptional<string>): void {
    if (
      path &&
      (isAbsolute(path) ||
        path.includes('\\') ||
        path.split('/').some((part) => part === '..' || part === '.') ||
        path.includes(':'))
    )
      throw new AppError('PERMISSION', 'Feature instruction path must stay inside the package')
  }

  private async writePackage(
    directory: string,
    definition: FeatureDefinition,
    pkg: Nullable<z.infer<typeof PackageSchema>>
  ): Promise<void> {
    const fallback = !definition.instructions && (!pkg?.agentSkill || !!definition.prompt)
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
