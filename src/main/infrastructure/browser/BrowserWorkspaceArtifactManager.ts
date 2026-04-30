import type {
  BrowserPageInspection,
  BrowserRecipeSkeleton,
  BrowserRecipeSkeletonLink,
  BrowserRecipeSkeletonStep,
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
  template?: 'login' | 'search' | 'pagination' | 'form_submit'
}

/** C3: Recipe 模板库 — 预设步骤骨架，避免模型每次从零推导 */
const RECIPE_TEMPLATES: Record<
  NonNullable<SaveBrowserRecipeSkeletonInput['template']>,
  BrowserRecipeSkeletonStep[]
> = {
  login: [
    {
      id: 'tpl_login_fill_username',
      kind: 'fill_field',
      title: '填写用户名 / 邮筱',
      instruction: '在用户名或邮筱输入框中填写账号。',
      input: { name: 'username', label: '用户名 / 邮筱', type: 'text', required: true },
    },
    {
      id: 'tpl_login_fill_password',
      kind: 'fill_field',
      title: '填写密码',
      instruction: '在密码输入框中填写密码。',
      input: { name: 'password', label: '密码', type: 'password', required: true },
    },
    {
      id: 'tpl_login_submit',
      kind: 'click_action',
      title: '点击登录按钮',
      instruction: '点击登录 / 提交按钮完成登录。',
    },
  ],
  search: [
    {
      id: 'tpl_search_fill_query',
      kind: 'fill_field',
      title: '填写搜索关键词',
      instruction: '在搜索输入框中填写搜索内容。',
      input: { name: 'query', label: '搜索关键词', type: 'text', required: true },
    },
    {
      id: 'tpl_search_submit',
      kind: 'click_action',
      title: '提交搜索',
      instruction: '点击搜索按钮或按 Enter 提交。',
    },
    {
      id: 'tpl_search_review',
      kind: 'review_page',
      title: '检查搜索结果',
      instruction: '检查返回的搜索结果列表是否符合预期。',
    },
  ],
  pagination: [
    {
      id: 'tpl_pagination_review_current',
      kind: 'review_page',
      title: '检查当前页内容',
      instruction: '检查当前页面数据是否完整。',
    },
    {
      id: 'tpl_pagination_next',
      kind: 'click_action',
      title: '点击下一页',
      instruction: '点击「下一页」/「下页」/『next』按钮加载下一页。',
      retryCount: 1,
    },
  ],
  form_submit: [
    {
      id: 'tpl_form_review',
      kind: 'review_section',
      title: '检查表单字段',
      instruction: '检查表单中的必填字段列表。',
    },
    {
      id: 'tpl_form_submit',
      kind: 'click_action',
      title: '提交表单',
      instruction: '点击提交按钮完成表单填写。',
    },
  ],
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
    const skeleton = buildBrowserRecipeSkeleton(
      input.inspection,
      input.sourceSnapshotPath ?? null
    )
    // C3: 模板步骤插入 — 将预设模板步骤合并到推导步骤前面，避免模型重复推导常见流程
    if (input.template) {
      const templateSteps = RECIPE_TEMPLATES[input.template] ?? []
      skeleton.suggestedSteps = [...templateSteps, ...skeleton.suggestedSteps]
      // 同步更新 inputs，添加模板中包含的输入字段
      const templateInputs = templateSteps
        .map((s) => s.input)
        .filter((inp): inp is NonNullable<typeof inp> => !!inp)
      skeleton.inputs = [...templateInputs, ...skeleton.inputs]
    }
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

function buildBrowserRecipeSkeleton(
  inspection: BrowserPageInspection,
  sourceSnapshotPath: string | null
): BrowserRecipeSkeleton {
  const sectionHeadings = inspection.headings
    .filter((entry) => entry.level <= 3)
    .map((entry) => entry.text)
    .filter(Boolean)
    .slice(0, 8)
  const primaryLinks = collectPrimaryRecipeLinks(inspection.links)
  const suggestedSteps = buildBrowserRecipeSteps(inspection, sectionHeadings, primaryLinks)
  const inputs = suggestedSteps
    .map((step) => step.input)
    .filter((input): input is NonNullable<typeof input> => !!input)

  return {
    version: 1,
    url: inspection.url,
    title: inspection.title,
    summary: buildBrowserRecipeSummary(inspection, sectionHeadings, primaryLinks),
    sourceSnapshotPath,
    sectionHeadings,
    primaryLinks,
    inputs,
    suggestedSteps,
    generatedAt: inspection.capturedAt,
  }
}

function buildBrowserRecipeSummary(
  inspection: BrowserPageInspection,
  sectionHeadings: string[],
  primaryLinks: BrowserRecipeSkeletonLink[]
): string {
  const parts = [
    inspection.title ? `页面标题是 ${inspection.title}` : null,
    sectionHeadings.length ? `可见主要分区 ${sectionHeadings.length} 个` : null,
    inspection.actions.length ? `主要动作 ${inspection.actions.length} 个` : null,
    inspection.formFields.length ? `表单字段 ${inspection.formFields.length} 个` : null,
    primaryLinks.length ? `可跟进链接 ${primaryLinks.length} 个` : null,
  ].filter(Boolean)

  return parts.join('，') || `为 ${inspection.url} 生成的基础页面 recipe`
}

function collectPrimaryRecipeLinks(links: BrowserPageInspection['links']): BrowserRecipeSkeletonLink[] {
  const seen = new Set<string>()
  const results: BrowserRecipeSkeletonLink[] = []

  for (const entry of links) {
    const href = entry.href.trim()
    if (!href || seen.has(href)) {
      continue
    }

    const text = entry.text.trim()
    if (!text) {
      continue
    }

    seen.add(href)
    results.push({
      text,
      href,
      target: entry.target ?? null,
    })

    if (results.length >= 8) {
      break
    }
  }

  return results
}

function buildBrowserRecipeSteps(
  inspection: BrowserPageInspection,
  sectionHeadings: string[],
  primaryLinks: BrowserRecipeSkeletonLink[]
): BrowserRecipeSkeletonStep[] {
  const steps: BrowserRecipeSkeletonStep[] = [
    {
      id: 'review-page',
      kind: 'review_page',
      title: 'Review current page',
      instruction: `确认当前页面标题、正文摘要和整体布局是否符合预期：${inspection.title || inspection.url}`,
    },
  ]

  if (sectionHeadings[0]) {
    steps.push({
      id: 'review-primary-section',
      kind: 'review_section',
      title: 'Review primary section',
      heading: sectionHeadings[0],
      instruction: `优先检查主要分区“${sectionHeadings[0]}”中的结构和关键交互点。`,
    })
  }

  const usedInputNames = new Set<string>()
  inspection.formFields.slice(0, 5).forEach((field, index) => {
    const inputName = buildUniqueBrowserRecipeInputName(
      buildBrowserRecipeInputName(field.name || field.label, index),
      usedInputNames
    )
    steps.push({
      id: index === 0 ? 'fill-primary-field' : `fill-field-${inputName.replace(/_/g, '-')}`,
      kind: 'fill_field',
      title: index === 0 ? 'Fill primary field' : `Fill ${field.label}`,
      text: field.label,
      target: field.target ?? null,
      input: {
        name: inputName,
        label: field.label,
        type: field.type || 'text',
        required: field.required,
      },
      instruction: `将字段“${field.label}”参数化为 recipe 输入，并在执行时填入对应值。`,
    })
  })

  if (inspection.actions[0]) {
    const action = inspection.actions[0]
    steps.push({
      id: 'click-primary-action',
      kind: 'click_action',
      title: 'Click primary action',
      text: action.text,
      target: action.target ?? null,
      instruction: `在确认前置条件后，点击主要动作“${action.text}”，并记录触发后的页面变化。`,
    })
  }

  if (primaryLinks[0]) {
    steps.push({
      id: 'follow-primary-link',
      kind: 'follow_link',
      title: 'Follow primary link',
      href: primaryLinks[0].href,
      text: primaryLinks[0].text,
      target: primaryLinks[0].target ?? null,
      instruction: `如果需要继续探索流程，优先跟进链接“${primaryLinks[0].text}”。`,
    })
  }

  if (primaryLinks.length > 1) {
    steps.push({
      id: 'extract-link-options',
      kind: 'extract_links',
      title: 'Extract alternative links',
      instruction: '整理当前页面其余可操作链接，作为后续流程分支候选。',
    })
  }

  return steps
}

function buildBrowserRecipeInputName(value: string | null | undefined, index = 0): string {
  const normalized = value
    ?.trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80)

  return normalized || `field_${index + 1}`
}

function buildUniqueBrowserRecipeInputName(value: string, usedInputNames: Set<string>): string {
  let candidate = value
  let suffix = 2
  while (usedInputNames.has(candidate)) {
    candidate = `${value}_${suffix}`
    suffix += 1
  }

  usedInputNames.add(candidate)
  return candidate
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
