import { access, copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, normalize } from 'node:path'

import { z } from 'zod'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

import { toolRequiresWorkspace } from './Helpers'

export const artifactTypeSchema = z.enum([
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
export const artifactExtensionByType: Record<string, string> = {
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
export type ProduceArtifactInput = {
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
export function sanitizeFilename(input: string, fallback: string): string {
  const cleaned = basename(input)
    // eslint-disable-next-line no-control-regex -- 文件名必须拒绝 ASCII 控制字符。
    .replaceAll(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replaceAll(/\s+/g, ' ')
    .trim()

  return cleaned.isBlank ? fallback : cleaned.slice(0, 120)
}

/** 根据显式类型或文件扩展名推断 artifact 类型。 */
export function normalizeArtifactType(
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
export function resolveArtifactPath(rootPath: string, type: string, filename?: string): string {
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
export function resolveSourcePath(rootPath: string, sourcePath: string): string {
  return normalize(isAbsolute(sourcePath) ? sourcePath : join(rootPath, sourcePath))
}
