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
import { artifactExtensionByType, artifactTypeSchema, normalizeArtifactType, resolveArtifactPath, resolveSourcePath, sanitizeFilename } from './Artifacts'
import type { ProduceArtifactInput } from './Artifacts'

/** 生成或复制可复用 artifact 文件。 */
const produceArtifact: VelaTool<ProduceArtifactInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '生成或复制可复用 artifact 文件。',
    suitable: ['需要保存 HTML 报告、Markdown、JSON/CSV、SVG、图片或后续可引用文件。'],
    forbidden: ['不要用它修改项目源码；项目文件修改用工作区编辑工具。'],
    usage: ['传 content 或 source_path；可传 type、filename、title、encoding。'],
    examples: ['保存报告：produce_artifact({ type: "html", filename: "report.html", content: "<h1>Report</h1>" })。'],
    notes: ['文件写入当前工作区的 .velaros/artifacts 目录。'],
  }),
  schema: z.object({
    type: artifactTypeSchema
      .optional()
      .describe(
        parameterDescription({
          description: 'artifact 类型。',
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
    title: z.string().min(1).max(120).optional().describe(
      parameterDescription({
        description: '面向用户的 artifact 标题。',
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
          description: '要复制进 artifact store 的现有文件。',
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
