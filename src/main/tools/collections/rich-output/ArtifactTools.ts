import { access, copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, normalize } from 'node:path'
import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../ToolTypes'
import { toolRequiresWorkspace } from './RichOutputToolHelpers'

const artifactTypeSchema = z.enum([
  'html',
  'svg',
  'markdown',
  'json',
  'csv',
  'text',
  'image',
  'pdf',
  'other',
])

const artifactExtensionByType: Record<string, string> = {
  html: '.html',
  svg: '.svg',
  markdown: '.md',
  json: '.json',
  csv: '.csv',
  text: '.txt',
  image: '.png',
  pdf: '.pdf',
  other: '.txt',
}

type ProduceArtifactInput = {
  type?: z.infer<typeof artifactTypeSchema>
  filename?: string
  title?: string
  content?: string
  source_path?: string
  encoding?: 'utf-8' | 'base64'
}

function sanitizeFilename(input: string, fallback: string): string {
  const cleaned = basename(input)
    .replaceAll(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replaceAll(/\s+/g, ' ')
    .trim()

  return cleaned.isBlank ? fallback : cleaned.slice(0, 120)
}

function normalizeArtifactType(
  input?: string,
  filename?: string
): z.infer<typeof artifactTypeSchema> {
  if (input && artifactTypeSchema.safeParse(input).success) {
    return input as z.infer<typeof artifactTypeSchema>
  }

  const ext = filename ? extname(filename).toLowerCase() : ''
  if (ext === '.html' || ext === '.htm') return 'html'
  if (ext === '.svg') return 'svg'
  if (ext === '.md' || ext === '.markdown') return 'markdown'
  if (ext === '.json') return 'json'
  if (ext === '.csv') return 'csv'
  if (ext === '.txt') return 'text'
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif'].includes(ext)) return 'image'
  if (ext === '.pdf') return 'pdf'
  return 'other'
}

function resolveArtifactPath(rootPath: string, type: string, filename?: string): string {
  const timestamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  const fallbackName = `artifact-${timestamp}${artifactExtensionByType[type] ?? '.txt'}`
  const safeFilename = sanitizeFilename(filename ?? fallbackName, fallbackName)
  const extension = extname(safeFilename)
  const finalFilename = extension
    ? safeFilename
    : `${safeFilename}${artifactExtensionByType[type] ?? '.txt'}`

  return join(rootPath, '.velaros', 'artifacts', type, finalFilename)
}

function resolveSourcePath(rootPath: string, sourcePath: string): string {
  return normalize(isAbsolute(sourcePath) ? sourcePath : join(rootPath, sourcePath))
}

const produceArtifact: VelaTool<ProduceArtifactInput> = {
  description:
    'Create a reusable artifact file from generated content or an existing source path. ' +
    'Use it for HTML reports, markdown documents, JSON/CSV data, SVGs, images, or other files that should be opened or referenced later.',
  schema: z.object({
    type: artifactTypeSchema
      .optional()
      .describe('Artifact type. Inferred from filename when omitted.'),
    filename: z
      .string()
      .min(1)
      .max(160)
      .optional()
      .describe('Output filename. Path separators are ignored.'),
    title: z.string().min(1).max(120).optional().describe('Human-friendly title for the artifact.'),
    content: z
      .string()
      .max(700_000)
      .optional()
      .describe('Content to write. For binary files, pass base64 and set encoding=base64.'),
    source_path: z
      .string()
      .min(1)
      .max(1200)
      .optional()
      .describe('Existing file to copy into the artifact store.'),
    encoding: z
      .enum(['utf-8', 'base64'])
      .optional()
      .describe('Encoding for content. Defaults to utf-8.'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()

    if (!input.content && !input.source_path) {
      throw new AppError('VALIDATION', 'produce_artifact requires either content or source_path.')
    }

    const rootPath = ctx.workspace.getRootPath()
    const artifactType = normalizeArtifactType(input.type, input.filename ?? input.source_path)
    const outputPath = resolveArtifactPath(
      rootPath,
      artifactType,
      input.filename ?? input.source_path
    )
    await mkdir(join(rootPath, '.velaros', 'artifacts', artifactType), { recursive: true })

    if (input.source_path) {
      const sourcePath = resolveSourcePath(rootPath, input.source_path)
      await access(sourcePath)
      await copyFile(sourcePath, outputPath)
    } else {
      const data =
        input.encoding === 'base64'
          ? Buffer.from(input.content ?? '', 'base64')
          : Buffer.from(input.content ?? '', 'utf8')
      await writeFile(outputPath, data)
    }

    const fileStats = await stat(outputPath)
    return {
      created: true,
      type: artifactType,
      title: input.title ?? null,
      filename: basename(outputPath),
      path: outputPath,
      bytes: fileStats.size,
    }
  },
}

const artifactTools = {
  produce_artifact: produceArtifact,
}

export { artifactTools }
