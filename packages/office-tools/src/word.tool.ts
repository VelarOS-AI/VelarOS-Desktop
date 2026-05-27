/**
 * wordTool.ts
 *
 * Word (.docx) 文档生成工具。
 * 依赖：officeShared（共享类型 + 路径辅助）
 */
import { readFile } from 'node:fs/promises'

import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  type FileChild,
  Footer,
  HeadingLevel,
  type IRunOptions,
  type ITableCellOptions,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableOfContents,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
} from 'docx'
import JSZip from 'jszip'
import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import {
  buildWorkspaceMutationSkippedResult,
  dirname,
  getFileStats,
  mkdir,
  normalizeExtensionPath,
  OfficeDocumentWriteCapability,
  type OfficeOutput,
  type OfficeToolContext,
  outputPathSchema,
  runWithDirectory,
  toolRequiresWorkspace,
  type VelaTool,
  writeOfficeBuffer,
} from './officeShared'
import { WordAcademicProfiles, WordDocumentRelsPath, WordDocumentXmlPath, WordPlainParagraphMaxChars, WordRelationshipElementRegex, WordRelationshipIdRegex, alignToDocx, appendWordDocumentBuffer, buildAcademicMetadataRows, buildAcademicWordFooter, buildAcademicWordFrontMatter, buildAcademicWordStyles, buildParagraphChildren, buildTextRun, buildWordChildren, buildWordDocument, buildWordTable, buildWordTableCell, collectWordRelationshipIds, createEmptyWordDocumentRelsXml, createUniqueWordRelationshipId, createWordDocumentGuidedSchema, createWordDocumentPresetSchema, createWordDocumentSchema, escapeRegExp, extractWordBodyChildrenXml, findWordBodyRange, findWordSectPrRange, getWordLanguage, insertWordBodyChildrenXml, isAcademicWordProfile, isMarkdownTableSeparator, mergeWordDocumentRelationships, normalizeCreateWordDocumentGuided, normalizeCreateWordDocumentPreset, normalizeWordBlocks, parseMarkdownTableAt, parseMarkdownTableRow, parseWordBulletLine, parseWordContentHeading, parseWordContentToBlocks, prepareWordDocumentOutputPath, replaceWordChildRelationshipReferences, replaceWordRelationshipElementId, shouldIncludeAcademicToc, splitLongWordText, wordBlockSchema, wordBlocksInputSchema, wordChildrenReferenceRelationship, wordDocumentMetadataSchema, wordDocumentProfileSchema, wordTableCellSchema, wordTextRunSchema } from './wordTool'
import type { CreateWordDocumentGuidedInput, CreateWordDocumentInput, CreateWordDocumentPresetInput, WordBlock, WordDocumentMetadata, WordDocumentProfile, WordTableCellInput, WordTextRun } from './wordTool'

// ─── Tool definition ────────────────────────────────────────────────────────────

const createWordDocument: VelaTool<CreateWordDocumentInput> = {
  description: toolDescription({
    categoryId: 'office',
    description: '生成 .docx Word 文档。',
    suitable: ['需要生成普通文档、学术论文、论文模板或带表格的 Word 文件。'],
    forbidden: ['不要用它生成 PDF、PPT 或 Excel。'],
    usage: ['传 outputPath，并提供 blocks 或 content；复杂样式用结构化 blocks。'],
    examples: ['生成文档：create_word_document({ outputPath: "report.docx", content: "# Summary\\nDetails" })。'],
    notes: ['结构化 blocks 支持富文本、多级标题、列表、表格和分页符。'],
  }),
  schema: createWordDocumentSchema as z.ZodType<CreateWordDocumentInput>,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'office',
        description: '用文本内容快速生成 Word 文档。',
        suitable: ['只需要 outputPath、content 和少量元数据。'],
        forbidden: ['不要用于富文本 runs 或精细表格样式。'],
        usage: ['传 outputPath 和 content；可传 title、overwrite。'],
        examples: ['preset({ outputPath: "note.docx", content: "# Note\\nBody" })。'],
        notes: ['content 支持 Markdown 和纯文本自动排版。'],
      }),
      schema: createWordDocumentPresetSchema,
      normalize: normalizeCreateWordDocumentPreset,
    },
    guided: {
      description: toolDescription({
        categoryId: 'office',
        description: '用文本内容和常见元数据生成 Word 文档。',
        suitable: ['需要设置作者、语言、模板、摘要、关键词或目录。'],
        forbidden: ['不要用于富文本 runs 和精细表格单元格样式。'],
        usage: ['传 outputPath 和 content；按需传 profile、metadata、includeTableOfContents。'],
        examples: ['guided({ outputPath: "paper.docx", content: "# Abstract", profile: "academic-paper" })。'],
        notes: ['复杂内容块保留给 direct/expert。'],
      }),
      schema: createWordDocumentGuidedSchema,
      normalize: normalizeCreateWordDocumentGuided,
    },
  },
  permissions: ['fs:read', 'fs:write'],
  capabilities: OfficeDocumentWriteCapability,
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: CreateWordDocumentInput, ctx: OfficeToolContext) => {
    const blocks = normalizeWordBlocks(input)
    if (blocks.isEmpty)
      throw new AppError(
        'VALIDATION',
        'create_word_document: blocks/content 为空或缺失。请传入结构化 blocks 数组，或传入 Markdown/纯文本字符串。'
      )
    ctx.abortSignal.throwIfAborted()
    // Office 产物写入前统一请求工作区 mutation 授权。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '生成 Word 文档',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareWordDocumentOutputPath(ctx, input)
      if (output.append) {
        // append 模式先生成临时 fragment docx，再把 XML body 合并进原文档。
        const fragmentDocument = new Document({
          title: input.title,
          creator: input.author ?? 'VelarOS',
          sections: [{ children: buildWordChildren({ blocks }) }],
        })
        const fragmentBuffer = await Packer.toBuffer(fragmentDocument)
        return appendWordDocumentBuffer(output, fragmentBuffer)
      }
      // 新建模式直接构建完整 document。
      const document = buildWordDocument({ ...input, blocks })
      const buffer = await Packer.toBuffer(document)
      return writeOfficeBuffer(output, buffer, 'docx')
    })
  },
}
const wordTools = {
  create_word_document: createWordDocument,
}

export { wordTools }
