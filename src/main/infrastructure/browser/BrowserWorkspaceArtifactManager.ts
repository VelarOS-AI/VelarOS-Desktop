import type {
  BrowserPageInspection,
  BrowserRecipeSkeleton,
  BrowserSiteContext,
  BrowserWorkspaceArtifactFormat,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactRecord,
  BrowserWorkspaceManifest,
  WorkspaceFileEntry,
  WorkspaceListOptions,
  WorkspaceReadFileResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'
import {
  applyBrowserRecipeTemplate,
  buildBrowserRecipeSkeleton,
  type BrowserRecipeTemplate,
} from './BrowserRecipeSkeletonBuilder'

const BrowserWorkspaceManifestVersion = 1 as const
const BrowserWorkspaceManifestPath = 'manifest.json'

const BrowserWorkspaceArtifactDirectoryMap: Record<BrowserWorkspaceArtifactKind, string> = {
  page: 'pages',
  recipe: 'recipes',
  extract: 'extracts',
  note: 'notes',
  run: 'runs',
}

const BrowserWorkspaceArtifactFormatExtensionMap: Record<BrowserWorkspaceArtifactFormat, string> = {
  json: 'json',
  text: 'txt',
  markdown: 'md',
  html: 'html',
}

interface BrowserWorkspaceArtifactAccess {
  readFile: (
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ) => Promise<WorkspaceReadFileResult>
  writeFile: (
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ) => Promise<WorkspaceWriteFileResult>
  listFiles: (options?: WorkspaceListOptions) => Promise<WorkspaceFileEntry[]>
}

interface WriteBrowserArtifactInput {
  context: BrowserSiteContext
  kind: BrowserWorkspaceArtifactKind
  format: BrowserWorkspaceArtifactFormat
  content: string
  name?: string
  overwrite?: boolean
}

interface SaveBrowserPageSnapshotInput {
  context: BrowserSiteContext
  inspection: BrowserPageInspection
  name?: string
  overwrite?: boolean
}

interface SaveBrowserRecipeSkeletonInput {
  context: BrowserSiteContext
  inspection: BrowserPageInspection
  sourceSnapshotPath?: string | null
  name?: string
  overwrite?: boolean
  /** C3: 预设模板名，自动在 suggestedSteps 前插入常用操作步骤骨架 */
  template?: BrowserRecipeTemplate
}

class BrowserWorkspaceArtifactManager {
  constructor(private readonly access: BrowserWorkspaceArtifactAccess) {}

  async ensureManifest(context: BrowserSiteContext): Promise<BrowserWorkspaceManifest> {
    const existingManifest = await this.tryLoadManifest()
    const savedAt = Date.now()
    const manifest: BrowserWorkspaceManifest = {
      version: BrowserWorkspaceManifestVersion,
      siteUrl: context.url,
      siteOrigin: getBrowserSiteOrigin(context.url),
      workspaceRoot: context.workspaceRoot,
      directories: BrowserWorkspaceArtifactDirectoryMap,
      createdAt: existingManifest?.createdAt ?? savedAt,
      lastActivatedAt: savedAt,
    }

    await this.access.writeFile(BrowserWorkspaceManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
      overwrite: true,
    })

    return manifest
  }

  async getManifest(context: BrowserSiteContext): Promise<BrowserWorkspaceManifest> {
    return (await this.tryLoadManifest()) ?? this.ensureManifest(context)
  }

  async listArtifacts(args: {
    context: BrowserSiteContext
    kind?: BrowserWorkspaceArtifactKind
    limit: number
  }): Promise<WorkspaceFileEntry[]> {
    await this.ensureManifest(args.context)
    const directories = args.kind
      ? [BrowserWorkspaceArtifactDirectoryMap[args.kind]]
      : Object.values(BrowserWorkspaceArtifactDirectoryMap)
    const entries = await Promise.all(
      directories.map(async (path) => {
        try {
          return await this.access.listFiles({
            path,
            recursive: true,
            maxDepth: 4,
            limit: args.limit,
          })
        } catch {
          return []
        }
      })
    )

    return entries.flat().slice(0, args.limit)
  }

  async writeArtifact(input: WriteBrowserArtifactInput): Promise<BrowserWorkspaceArtifactRecord> {
    const manifest = await this.ensureManifest(input.context)
    const relativePath = buildBrowserArtifactRelativePath(input.kind, input.format, input.name)
    const result = await this.access.writeFile(relativePath, input.content, {
      overwrite: input.overwrite === true,
    })

    return {
      kind: input.kind,
      format: input.format,
      path: result.path,
      relativePath,
      bytes: result.bytes,
      savedAt: manifest.lastActivatedAt,
    }
  }

  async savePageSnapshot(
    input: SaveBrowserPageSnapshotInput
  ): Promise<{
    artifact: BrowserWorkspaceArtifactRecord
    page: {
      url: string
      title: string
      capturedAt: number
      headings: number
      links: number
      textChars: number
    }
  }> {
    const artifact = await this.writeArtifact({
      context: input.context,
      kind: 'page',
      format: 'json',
      content: `${JSON.stringify(input.inspection, null, 2)}\n`,
      name:
        input.name
        || buildBrowserPageSnapshotName(input.inspection.url, input.inspection.title),
      overwrite: input.overwrite,
    })

    return {
      artifact,
      page: {
        url: input.inspection.url,
        title: input.inspection.title,
        capturedAt: input.inspection.capturedAt,
        headings: input.inspection.headings.length,
        links: input.inspection.links.length,
        textChars: input.inspection.text.length,
      },
    }
  }

  async saveRecipeSkeleton(
    input: SaveBrowserRecipeSkeletonInput
  ): Promise<{
    artifact: BrowserWorkspaceArtifactRecord
    recipe: {
      url: string
      title: string
      stepCount: number
      linkCount: number
    }
    skeleton: BrowserRecipeSkeleton
  }> {
    const baseSkeleton = buildBrowserRecipeSkeleton(
      input.inspection,
      input.sourceSnapshotPath ?? null
    )
    // C3: 模板步骤插入 — 将预设模板步骤合并到推导步骤前面，避免模型重复推导常见流程
    const skeleton = input.template
      ? applyBrowserRecipeTemplate(baseSkeleton, input.template)
      : baseSkeleton
    const artifact = await this.writeArtifact({
      context: input.context,
      kind: 'recipe',
      format: 'json',
      content: `${JSON.stringify(skeleton, null, 2)}\n`,
      name:
        input.name
        || buildBrowserRecipeSkeletonName(input.inspection.url, input.inspection.title),
      overwrite: input.overwrite,
    })

    return {
      artifact,
      recipe: {
        url: skeleton.url,
        title: skeleton.title,
        stepCount: skeleton.suggestedSteps.length,
        linkCount: skeleton.primaryLinks.length,
      },
      skeleton,
    }
  }

  private async tryLoadManifest(): Promise<BrowserWorkspaceManifest | null> {
    try {
      const file = await this.access.readFile(BrowserWorkspaceManifestPath, 1, undefined, 200000)
      const parsed = JSON.parse(file.content) as Partial<BrowserWorkspaceManifest>
      if (
        parsed.version === BrowserWorkspaceManifestVersion &&
        typeof parsed.siteUrl === 'string' &&
        typeof parsed.workspaceRoot === 'string' &&
        typeof parsed.createdAt === 'number' &&
        typeof parsed.lastActivatedAt === 'number' &&
        parsed.directories &&
        typeof parsed.directories === 'object'
      ) {
        return parsed as BrowserWorkspaceManifest
      }
    } catch {
      // Ignore invalid or missing manifest and let ensureManifest regenerate it.
    }

    return null
  }
}

function buildBrowserPageSnapshotName(url: string, fallbackTitle?: string): string {
  try {
    const parsedUrl = new URL(url)
    const normalizedPath = `${parsedUrl.pathname}${parsedUrl.search}`
      .replace(/^\/+/, '')
      .replace(/\/+/g, '-')
    const candidate = normalizedPath || fallbackTitle || 'home'
    return slugifyArtifactName(candidate, 'page')
  } catch {
    return slugifyArtifactName(fallbackTitle || url, 'page')
  }
}

function buildBrowserRecipeSkeletonName(url: string, fallbackTitle?: string): string {
  return `${buildBrowserPageSnapshotName(url, fallbackTitle)}-skeleton`
}

function buildBrowserArtifactRelativePath(
  kind: BrowserWorkspaceArtifactKind,
  format: BrowserWorkspaceArtifactFormat,
  name?: string
): string {
  const directory = BrowserWorkspaceArtifactDirectoryMap[kind]
  const extension = BrowserWorkspaceArtifactFormatExtensionMap[format]
  const slug = slugifyArtifactName(name, kind)
  return `${directory}/${slug}.${extension}`
}

function getBrowserSiteOrigin(url: string): string | null {
  try {
    const parsedUrl = new URL(url)
    return parsedUrl.origin !== 'null' ? parsedUrl.origin : null
  } catch {
    return null
  }
}

function slugifyArtifactName(value: string | undefined, fallbackPrefix: string): string {
  const normalized =
    value
      ?.trim()
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) ?? ''

  if (normalized) {
    return normalized
  }

  const timePart = new Date().toISOString().replace(/[:.]/g, '-')
  return `${fallbackPrefix}-${timePart}`
}

function createBrowserWorkspaceArtifactAccess(
  args: BrowserWorkspaceArtifactAccess
): BrowserWorkspaceArtifactManager {
  return new BrowserWorkspaceArtifactManager(args)
}

export {
  BrowserWorkspaceArtifactDirectoryMap,
  BrowserWorkspaceArtifactFormatExtensionMap,
  BrowserWorkspaceManifestPath,
  BrowserWorkspaceManifestVersion,
  BrowserWorkspaceArtifactManager,
  buildBrowserArtifactRelativePath,
  buildBrowserPageSnapshotName,
  buildBrowserRecipeSkeleton,
  buildBrowserRecipeSkeletonName,
  createBrowserWorkspaceArtifactAccess,
}
export type { BrowserWorkspaceArtifactAccess }
