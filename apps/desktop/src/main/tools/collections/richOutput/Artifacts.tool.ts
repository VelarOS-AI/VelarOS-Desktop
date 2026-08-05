import { access, copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

import type { ProduceArtifactInput } from './Artifacts'
import {
  artifactTypeSchema,
  normalizeArtifactType,
  resolveArtifactPath,
  resolveSourcePath,
} from './Artifacts'

/** 把生成内容或已有文件导出到工作区交付目录。 */
const produceArtifact = defineVelaTool<ProduceArtifactInput>({
  name: 'artifact:produce',
  role: 'render',
  category: 'interaction',
  summary: '导出可下载、可继续打开的工作区文件。',
  suitable: ['需要交付 HTML 文件、Markdown、JSON/CSV、SVG、图片或后续可引用文件。'],
  forbidden: [
    '不要用它修改项目源码；项目文件修改用工作区编辑工具。',
    '不要用它生成聊天内的 HTML 实时预览；HTML 实时预览必须直接输出 <artifact>/<patch> 协议。',
  ],
  usage: ['传 content 或 source_path；可传 type、filename、title、encoding。'],
  examples: [{ type: 'html', filename: 'report.html', content: '<h1>Report</h1>' }],
  notes: ['文件写入当前工作区的导出目录。'],
  schema: z.object({
    type: artifactTypeSchema.optional().describe(
      parameterDescription({
        description: '导出文件类型。',
        notes: ['省略时从 filename 推断。'],
      })
    ),
    filename: z
      .string()
      .min(1)
      .max(160)
      .optional()
      .describe(
        parameterDescription({
          description: '输出文件名。',
          notes: ['路径分隔符会被忽略。'],
        })
      ),
    title: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe(
        parameterDescription({
          description: '面向用户的文件标题。',
        })
      ),
    content: z
      .string()
      .max(700_000)
      .optional()
      .describe(
        parameterDescription({
          description: '要写入的内容。',
          usage: ['二进制文件传 base64，并设置 encoding=base64。'],
        })
      ),
    source_path: z
      .string()
      .min(1)
      .max(1200)
      .optional()
      .describe(
        parameterDescription({
          description: '要复制进工作区导出目录的现有文件。',
        })
      ),
    encoding: z
      .enum(['utf-8', 'base64'])
      .optional()
      .describe(
        parameterDescription({
          description: 'content 的编码。',
          values: ['utf-8：普通文本。', 'base64：base64 编码内容。'],
          notes: ['默认 utf-8。'],
        })
      ),
  }),
  permissions: ['fs:read', 'fs:write'],
  // 浏览器空间没有可写的交付目录（站点工作区是登录态与缓存，不是产物区）；其余空间一律可用：
  // 项目空间写项目根，system/game 写会话的 scratch 执行根（`getExecutionRootPath` 惰性物化）。
  // 这条曾经写成「有项目根 **或** 处于方案模式」，于是 system 空间只有开着方案模式才交付得出
  // 文件；方案模式 2026-08-05 已处决，那半边条件不能跟着一起消失——它承载的是真实能力。
  isAvailable: (ctx) => ctx.hasProjectRoot() || !ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()

    // content 和 source_path 至少提供一个；两者都空时没有可产出的内容。
    if (!input.content && !input.source_path) {
      throw new AppError('VALIDATION', 'artifact:produce requires either content or source_path.')
    }

    const rootPath = ctx.project.getRootPath()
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
})

/** rich-output artifact 工具出口。 */
const artifactTools = {
  'artifact:produce': produceArtifact,
}
export { artifactTools }
