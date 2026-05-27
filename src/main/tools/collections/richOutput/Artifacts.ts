import { access, copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, normalize } from 'node:path'

import { z } from 'zod'

import { AppError } from '@shared/error'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

import { toolRequiresWorkspace } from './Helpers'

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

/** artifact 类型到默认扩展名的映射。 */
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

/** produce_artifact 工具入参。 */
type ProduceArtifactInput = {
  /** artifact 类型；为空时从 filename/source_path 推断。 */
  type?: z.infer<typeof artifactTypeSchema>
  /** 输出文件名；路径分隔符会被丢弃。 */
  filename?: string
  /** 给 UI 展示的人类标题。 */
  title?: string
  /** 直接写入的内容。 */
  content?: string
  /** 要复制进 artifact store 的已有文件。 */
  source_path?: string
  /** content 编码。 */
  encoding?: 'utf-8' | 'base64'
}

/** 清理文件名中的路径和非法字符，限制长度。 */
function sanitizeFilename(input: string, fallback: string): string {
  const cleaned = basename(input)
    // eslint-disable-next-line no-control-regex -- 文件名必须拒绝 ASCII 控制字符。
    .replaceAll(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replaceAll(/\s+/g, ' ')
    .trim()

  return cleaned.isBlank ? fallback : cleaned.slice(0, 120)
}

/** 根据显式类型或文件扩展名推断 artifact 类型。 */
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

/** 生成 .velaros/artifacts/<type>/ 下的最终输出路径。 */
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

/** 将 source_path 解析到工作区根目录下或保持绝对路径。 */
function resolveSourcePath(rootPath: string, sourcePath: string): string {
  return normalize(isAbsolute(sourcePath) ? sourcePath : join(rootPath, sourcePath))
}

/** 生成或复制可复用 artifact 文件。 */
const produceArtifact: VelaTool<ProduceArtifactInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      'Create a reusable artifact file from generated content or an existing source path. ' +
      'Use it for HTML reports, markdown documents, JSON/CSV data, SVGs, images, or other files that should be opened or referenced later.',
  }),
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

    // content 和 source_path 至少提供一个；两者都空时没有可产出的内容。
    if (!input.content && !input.source_path) {
      throw new AppError('VALIDATION', 'produce_artifact requires either content or source_path.')
    }

    const rootPath = ctx.workspace.getRootPath()
    // 类型用于决定输出目录和默认扩展名。
    const artifactType = normalizeArtifactType(input.type, input.filename ?? input.source_path)
    const outputPath = resolveArtifactPath(
      rootPath,
      artifactType,
      input.filename ?? input.source_path
    )
    await mkdir(join(rootPath, '.velaros', 'artifacts', artifactType), { recursive: true })

    if (input.source_path) {
      // 复制已有文件时先检查可访问性，避免 copyFile 抛出难读错误。
      const sourcePath = resolveSourcePath(rootPath, input.source_path)
      await access(sourcePath)
      await copyFile(sourcePath, outputPath)
    } else {
      // base64 用于图片/PDF 等二进制内容；默认按 utf8 写文本。
      const data =
        input.encoding === 'base64'
          ? Buffer.from(input.content ?? '', 'base64')
          : Buffer.from(input.content ?? '', 'utf8')
      await writeFile(outputPath, data)
    }

    // 写入后读取文件大小，返回给 UI 和模型确认。
    const fileStats = await stat(outputPath)
    return {
      created: true,
      type: artifactType,
      title: toNullable(input.title),
      filename: basename(outputPath),
      path: outputPath,
      bytes: fileStats.size,
    }
  },
}

/** rich-output artifact 工具出口。 */
const artifactTools = {
  produce_artifact: produceArtifact,
}

export { artifactTools }
