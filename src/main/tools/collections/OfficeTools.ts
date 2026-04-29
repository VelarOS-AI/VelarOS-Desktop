import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type FileChild,
} from 'docx'
import { Workbook, type CellValue } from 'exceljs'
import PptxGenJS from 'pptxgenjs'
import { z } from 'zod'
import { AppError } from '@shared/error'
import {
  isInternalWorkspaceDirectoryName,
  isInternalWorkspaceEntryName,
} from '@shared/constants/workspaceVisibility'
import type { ToolContext, VelaTool } from '../ToolTypes'

type OfficeToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

type OfficeOutput = {
  path: string
  bytes: number
  created: boolean
  changed: boolean
  kind: 'docx' | 'pptx' | 'xlsx'
}

type WordBlock =
  | { kind: 'heading'; text: string; level?: 1 | 2 | 3 }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'table'; rows: string[][]; header?: boolean }

type CreateWordDocumentInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  blocks: WordBlock[]
  overwrite?: boolean
}

type PresentationSlideInput = {
  title?: string
  subtitle?: string
  body?: string
  bullets?: string[]
  table?: {
    rows: string[][]
    header?: boolean
  }
  speakerNotes?: string[]
}

type CreatePresentationInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  layout?: 'wide' | 'standard'
  theme?: {
    accentColor?: string
    backgroundColor?: string
    textColor?: string
  }
  slides: PresentationSlideInput[]
  overwrite?: boolean
}

type SpreadsheetCellValue = string | number | boolean | null

type SpreadsheetSheetInput = {
  name: string
  columns?: string[]
  rows: SpreadsheetCellValue[][]
  freezeHeader?: boolean
}

type CreateSpreadsheetInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  sheets: SpreadsheetSheetInput[]
  overwrite?: boolean
}

const hexColorSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{6}$/)
  .describe('6 位十六进制颜色，不包含 #')

const outputPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输出文件路径，支持相对当前工作区的路径；无扩展名时会自动补齐')

const stringCellSchema = z.string().max(4000)
const stringRowSchema = z.array(stringCellSchema).min(1).max(30)
const stringTableRowsSchema = z.array(stringRowSchema).min(1).max(200)
const spreadsheetCellSchema = z.union([z.string().max(4000), z.number(), z.boolean(), z.null()])

const wordBlockSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('heading'),
    text: z.string().min(1).max(300),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  }),
  z.object({
    kind: z.literal('paragraph'),
    text: z.string().min(1).max(20_000),
  }),
  z.object({
    kind: z.literal('bullets'),
    items: z.array(z.string().min(1).max(1000)).min(1).max(80),
  }),
  z.object({
    kind: z.literal('table'),
    rows: stringTableRowsSchema,
    header: z.boolean().optional().describe('第一行是否作为表头加粗'),
  }),
])

const createWordDocumentSchema = z.object({
  cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional().describe('文档标题'),
  author: z.string().min(1).max(120).optional().describe('作者元数据'),
  blocks: z.array(wordBlockSchema).min(1).max(120).describe('Word 文档内容块'),
  overwrite: z.boolean().optional().describe('目标文件已存在时是否覆盖'),
})

const presentationSlideSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  subtitle: z.string().min(1).max(240).optional(),
  body: z.string().min(1).max(5000).optional(),
  bullets: z.array(z.string().min(1).max(600)).min(1).max(18).optional(),
  table: z
    .object({
      rows: stringTableRowsSchema,
      header: z.boolean().optional().describe('第一行是否作为表头着色'),
    })
    .optional(),
  speakerNotes: z.array(z.string().min(1).max(2000)).max(20).optional(),
})

const createPresentationSchema = z.object({
  cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional().describe('演示文稿标题'),
  author: z.string().min(1).max(120).optional().describe('作者元数据'),
  layout: z.enum(['wide', 'standard']).optional().describe('wide=16:9，standard=4:3'),
  theme: z
    .object({
      accentColor: hexColorSchema.optional(),
      backgroundColor: hexColorSchema.optional(),
      textColor: hexColorSchema.optional(),
    })
    .optional(),
  slides: z.array(presentationSlideSchema).min(1).max(80).describe('幻灯片列表'),
  overwrite: z.boolean().optional().describe('目标文件已存在时是否覆盖'),
})

const createSpreadsheetSchema = z.object({
  cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional().describe('工作簿标题'),
  author: z.string().min(1).max(120).optional().describe('作者元数据'),
  sheets: z
    .array(
      z.object({
        name: z.string().min(1).max(31),
        columns: z.array(z.string().min(1).max(120)).min(1).max(80).optional(),
        rows: z.array(z.array(spreadsheetCellSchema).max(80)).min(1).max(5000),
        freezeHeader: z.boolean().optional().describe('是否冻结第一行'),
      })
    )
    .min(1)
    .max(20)
    .describe('工作表列表'),
  overwrite: z.boolean().optional().describe('目标文件已存在时是否覆盖'),
})

function toolRequiresWorkspace(ctx: ToolContext): boolean {
  return ctx.hasWorkspaceRoot()
}

async function runWithDirectory<T>(
  ctx: OfficeToolContext,
  cwd: string | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (!cwd) {
    return action()
  }

  return ctx.workspace.runInDirectory(cwd, action)
}

function normalizeExtensionPath(rootPath: string, outputPath: string, extension: string): string {
  const trimmedPath = outputPath.trim()
  if (!trimmedPath) {
    throw new AppError('VALIDATION', '输出路径不能为空。')
  }

  const basePath = isAbsolute(trimmedPath) ? resolve(trimmedPath) : resolve(rootPath, trimmedPath)
  const currentExtension = extname(basePath).toLowerCase()

  if (currentExtension && currentExtension !== extension) {
    throw new AppError('VALIDATION', `输出文件扩展名必须是 ${extension}。`)
  }

  const resolvedPath = currentExtension ? basePath : `${basePath}${extension}`
  const relativePath = relative(rootPath, resolvedPath)
  if (relativePath === '..' || relativePath.startsWith(`..${sep}`)) {
    throw new AppError('PERMISSION', `路径超出工作区范围：${outputPath}`)
  }

  const segments = (relativePath || '').split(sep).filter(Boolean)
  if (
    segments.some(
      (segment) =>
        isInternalWorkspaceEntryName(segment) || isInternalWorkspaceDirectoryName(segment)
    )
  ) {
    throw new AppError('PERMISSION', `路径属于内部保留工作区，模型不可访问：${outputPath}`)
  }

  return resolvedPath
}

async function prepareOfficeOutputPath(
  ctx: OfficeToolContext,
  outputPath: string,
  extension: string,
  overwrite?: boolean
): Promise<{ path: string; created: boolean }> {
  const resolvedPath = normalizeExtensionPath(ctx.workspace.getRootPath(), outputPath, extension)
  const existing = await getFileStats(resolvedPath)
  if (existing && !existing.isFile()) {
    throw new AppError('VALIDATION', `目标路径不是文件：${outputPath}`)
  }

  if (existing && overwrite !== true) {
    throw new AppError(
      'VALIDATION',
      `文件已存在，覆盖写入需要显式设置 overwrite=true：${outputPath}`
    )
  }

  await mkdir(dirname(resolvedPath), { recursive: true })
  return {
    path: resolvedPath,
    created: !existing,
  }
}

async function getFileStats(path: string): Promise<Awaited<ReturnType<typeof stat>> | null> {
  try {
    return await stat(path)
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'ENOENT'
    ) {
      return null
    }

    throw error
  }
}

async function writeOfficeBuffer(
  prepared: { path: string; created: boolean },
  data: Buffer | Uint8Array,
  kind: OfficeOutput['kind']
): Promise<OfficeOutput> {
  await writeFile(prepared.path, data)
  const fileStats = await stat(prepared.path)

  return {
    path: prepared.path,
    bytes: fileStats.size,
    created: prepared.created,
    changed: true,
    kind,
  }
}

function normalizeStringRows(rows: string[][]): string[][] {
  const width = Math.max(1, ...rows.map((row) => row.length))
  return rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ''))
}

function createWordParagraphs(text: string): Paragraph[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => new Paragraph({ text: line, spacing: { after: 160 } }))
}

function createWordTable(block: Extract<WordBlock, { kind: 'table' }>): Table {
  const rows = normalizeStringRows(block.rows)

  return new Table({
    width: {
      size: 100,
      type: WidthType.PERCENTAGE,
    },
    rows: rows.map(
      (row, rowIndex) =>
        new TableRow({
          children: row.map(
            (cell) =>
              new TableCell({
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: cell,
                        bold: block.header === true && rowIndex === 0,
                      }),
                    ],
                  }),
                ],
              })
          ),
        })
    ),
  })
}

function createWordChildren(input: CreateWordDocumentInput): FileChild[] {
  const children: FileChild[] = []
  if (input.title) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        heading: HeadingLevel.TITLE,
        spacing: { after: 320 },
        children: [new TextRun({ text: input.title, bold: true, size: 36 })],
      })
    )
  }

  for (const block of input.blocks) {
    switch (block.kind) {
      case 'heading':
        children.push(
          new Paragraph({
            text: block.text,
            heading:
              block.level === 3
                ? HeadingLevel.HEADING_3
                : block.level === 2
                  ? HeadingLevel.HEADING_2
                  : HeadingLevel.HEADING_1,
            spacing: { before: 120, after: 160 },
          })
        )
        break
      case 'paragraph':
        children.push(...createWordParagraphs(block.text))
        break
      case 'bullets':
        children.push(
          ...block.items.map(
            (item) =>
              new Paragraph({
                text: item,
                bullet: { level: 0 },
                spacing: { after: 80 },
              })
          )
        )
        break
      case 'table':
        children.push(createWordTable(block))
        break
    }
  }

  return children
}

const createWordDocument: VelaTool<CreateWordDocumentInput> = {
  description:
    '生成 .docx Word 文档。适合报告、纪要、方案、说明书和带表格的结构化文档；直接输出到当前工作区，不需要临时 Python 脚本。',
  schema: createWordDocumentSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.docx', input.overwrite)
      const document = new Document({
        title: input.title,
        creator: input.author ?? 'VelarOS',
        sections: [
          {
            children: createWordChildren(input),
          },
        ],
      })
      const buffer = await Packer.toBuffer(document)
      return writeOfficeBuffer(output, buffer, 'docx')
    })
  },
}

function addPresentationSlide(
  pptx: PptxGenJS,
  slideInput: PresentationSlideInput,
  theme: Required<NonNullable<CreatePresentationInput['theme']>>,
  slideNumber: number
): void {
  const slide = pptx.addSlide()
  slide.background = { color: theme.backgroundColor }

  const hasTitle = !!slideInput.title
  if (hasTitle) {
    slide.addText(slideInput.title ?? '', {
      x: 0.55,
      y: 0.35,
      w: 12.2,
      h: 0.55,
      fontFace: 'Aptos Display',
      fontSize: 28,
      bold: true,
      color: theme.accentColor,
      margin: 0,
      breakLine: false,
      fit: 'shrink',
    })
  }

  if (slideInput.subtitle) {
    slide.addText(slideInput.subtitle, {
      x: 0.58,
      y: hasTitle ? 0.98 : 0.48,
      w: 11.9,
      h: 0.36,
      fontFace: 'Aptos',
      fontSize: 13,
      color: theme.textColor,
      margin: 0,
      fit: 'shrink',
    })
  }

  let currentY = hasTitle ? (slideInput.subtitle ? 1.55 : 1.25) : 0.75
  if (slideInput.body) {
    slide.addText(slideInput.body, {
      x: 0.7,
      y: currentY,
      w: 11.9,
      h: slideInput.bullets?.length || slideInput.table ? 1.2 : 4.8,
      fontFace: 'Aptos',
      fontSize: 17,
      color: theme.textColor,
      margin: 0.05,
      breakLine: false,
      fit: 'shrink',
      valign: 'middle',
    })
    currentY += slideInput.bullets?.length || slideInput.table ? 1.35 : 0
  }

  if (slideInput.bullets?.length) {
    slide.addText(slideInput.bullets.join('\n'), {
      x: 0.95,
      y: currentY,
      w: 11.2,
      h: slideInput.table ? 2.1 : 4.6,
      fontFace: 'Aptos',
      fontSize: 17,
      color: theme.textColor,
      margin: 0.05,
      fit: 'shrink',
      bullet: { type: 'bullet', indent: 18 },
      breakLine: true,
    })
    currentY += slideInput.table ? 2.25 : 0
  }

  if (slideInput.table) {
    const rows = normalizeStringRows(slideInput.table.rows)
    slide.addTable(
      rows.map((row, rowIndex) =>
        row.map((cell) => ({
          text: cell,
          options: {
            bold: slideInput.table?.header === true && rowIndex === 0,
            color: rowIndex === 0 && slideInput.table?.header === true ? 'FFFFFF' : theme.textColor,
            fill:
              rowIndex === 0 && slideInput.table?.header === true
                ? { color: theme.accentColor }
                : { color: 'FFFFFF', transparency: 100 },
          },
        }))
      ),
      {
        x: 0.7,
        y: Math.min(currentY, 4.6),
        w: 11.9,
        h: 1.8,
        fontFace: 'Aptos',
        fontSize: 11,
        color: theme.textColor,
        border: { color: 'D6DEE8', pt: 1 },
        margin: 0.06,
      }
    )
  }

  slide.addText(String(slideNumber), {
    x: 12.25,
    y: 7.12,
    w: 0.5,
    h: 0.18,
    fontSize: 8,
    color: '7C8794',
    margin: 0,
    align: 'right',
  })

  if (slideInput.speakerNotes?.length) {
    slide.addNotes(slideInput.speakerNotes.join('\n'))
  }
}

const createPresentation: VelaTool<CreatePresentationInput> = {
  description:
    '生成 .pptx PowerPoint 演示文稿。适合提案、汇报、培训材料和包含标题、正文、要点、表格、备注的幻灯片；直接输出到当前工作区，不需要临时 Python 脚本。',
  schema: createPresentationSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pptx', input.overwrite)
      const pptx = new PptxGenJS()
      pptx.layout = input.layout === 'standard' ? 'LAYOUT_4x3' : 'LAYOUT_WIDE'
      pptx.author = input.author ?? 'VelarOS'
      pptx.company = 'VelarOS'
      pptx.subject = input.title ?? 'Generated presentation'
      pptx.title = input.title ?? output.path
      pptx.theme = {
        headFontFace: 'Aptos Display',
        bodyFontFace: 'Aptos',
      }
      const theme = {
        accentColor: input.theme?.accentColor ?? '2563EB',
        backgroundColor: input.theme?.backgroundColor ?? 'F8FAFC',
        textColor: input.theme?.textColor ?? '1F2937',
      }

      input.slides.forEach((slide, index) => {
        addPresentationSlide(pptx, slide, theme, index + 1)
      })

      await pptx.writeFile({ fileName: output.path })
      const fileStats = await stat(output.path)
      return {
        path: output.path,
        bytes: fileStats.size,
        created: output.created,
        changed: true,
        kind: 'pptx',
      } satisfies OfficeOutput
    })
  },
}

function normalizeSheetName(name: string, index: number): string {
  const cleaned = name.replaceAll(/[*?:/\\[\]]/g, '-').trim()
  return (cleaned || `Sheet ${index + 1}`).slice(0, 31)
}

function toExcelCellValue(value: SpreadsheetCellValue): CellValue {
  if (typeof value === 'string' && value.startsWith('=') && value.length > 1) {
    return { formula: value.slice(1) }
  }

  return value
}

function applySpreadsheetWidths(sheet: ReturnType<Workbook['addWorksheet']>): void {
  sheet.columns.forEach((column) => {
    let maxLength = 10
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const text =
        typeof cell.value === 'object' && cell.value !== null && 'formula' in cell.value
          ? `=${String(cell.value.formula)}`
          : String(cell.value ?? '')
      maxLength = Math.max(maxLength, Math.min(40, text.length + 2))
    })
    column.width = maxLength
  })
}

const createSpreadsheet: VelaTool<CreateSpreadsheetInput> = {
  description:
    '生成 .xlsx Excel 工作簿。适合数据表、清单、预算、排期和多工作表结构化数据；支持列头、冻结表头和以 = 开头的公式，直接输出到当前工作区。',
  schema: createSpreadsheetSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.xlsx', input.overwrite)
      const workbook = new Workbook()
      workbook.creator = input.author ?? 'VelarOS'
      workbook.lastModifiedBy = input.author ?? 'VelarOS'
      workbook.created = new Date()
      workbook.modified = new Date()
      workbook.title = input.title ?? ''

      input.sheets.forEach((sheetInput, index) => {
        const sheet = workbook.addWorksheet(normalizeSheetName(sheetInput.name, index), {
          views: sheetInput.freezeHeader ? [{ state: 'frozen', xSplit: 0, ySplit: 1 }] : undefined,
        })

        if (sheetInput.columns?.length) {
          const header = sheet.addRow(sheetInput.columns)
          header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
          header.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF2563EB' },
          }
        }

        for (const row of sheetInput.rows) {
          sheet.addRow(row.map(toExcelCellValue))
        }

        applySpreadsheetWidths(sheet)
      })

      const buffer = await workbook.xlsx.writeBuffer()
      return writeOfficeBuffer(output, Buffer.from(buffer), 'xlsx')
    })
  },
}

export const officeTools = {
  create_word_document: createWordDocument,
  create_presentation: createPresentation,
  create_spreadsheet: createSpreadsheet,
}
