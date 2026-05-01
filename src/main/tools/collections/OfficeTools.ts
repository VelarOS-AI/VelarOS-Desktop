import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  type FileChild,
  type IParagraphOptions,
  type IRunOptions,
  type ITableCellOptions,
} from 'docx'
import { Workbook, type CellHyperlinkValue, type CellValue } from 'exceljs'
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

// ─────────────────────────────────────────────
// Word types
// ─────────────────────────────────────────────

type WordTextRun = {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string        // 6-digit hex, no #
  highlight?: 'yellow' | 'green' | 'cyan' | 'magenta' | 'blue' | 'red' | 'darkBlue' | 'darkCyan' | 'darkGreen' | 'darkMagenta' | 'darkRed' | 'darkYellow' | 'darkGray' | 'lightGray' | 'black'
  fontSize?: number     // half-points, e.g. 24 = 12pt
  font?: string
  superScript?: boolean
  subScript?: boolean
  link?: string         // makes this run a hyperlink
  break?: number        // number of line breaks after
}

type WordTableCellInput = {
  text?: string
  runs?: WordTextRun[]
  bold?: boolean
  color?: string
  bgColor?: string      // 6-digit hex fill
  align?: 'left' | 'center' | 'right' | 'justify'
  verticalAlign?: 'top' | 'center' | 'bottom'
  columnSpan?: number
  rowSpan?: number
}

type WordBlock =
  | {
      kind: 'heading'
      text: string
      level?: 1 | 2 | 3
      color?: string
      align?: 'left' | 'center' | 'right'
    }
  | {
      kind: 'paragraph'
      /** Plain text - newlines become separate paragraphs */
      text?: string
      /** Rich runs - overrides text */
      runs?: WordTextRun[]
      align?: 'left' | 'center' | 'right' | 'justify'
      spaceBefore?: number
      spaceAfter?: number
      indent?: number
    }
  | {
      kind: 'bullets'
      items: Array<string | { text: string; runs?: WordTextRun[]; level?: number }>
    }
  | {
      kind: 'table'
      rows: WordTableCellInput[][]
      header?: boolean
      headerBgColor?: string
      borderColor?: string
      widthPct?: number
    }
  | {
      kind: 'pageBreak'
    }

type CreateWordDocumentInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  blocks: WordBlock[]
  overwrite?: boolean
}

// ─────────────────────────────────────────────
// PPT types
// ─────────────────────────────────────────────

type PptTextProps = {
  text: string
  options?: PptxGenJS.TextPropsOptions
}

type PptElement =
  | {
      kind: 'text'
      /** Either a plain string or rich TextProps array */
      value: string | PptTextProps[]
      x: number; y: number; w: number; h: number
      options?: PptxGenJS.TextPropsOptions
    }
  | {
      kind: 'table'
      rows: PptxGenJS.TableRow[]
      x: number; y: number; w: number; h: number
      options?: PptxGenJS.TableProps
    }
  | {
      kind: 'shape'
      shape: keyof typeof PptxGenJS.ShapeType | string
      x: number; y: number; w: number; h: number
      options?: PptxGenJS.ShapeProps
    }
  | {
      kind: 'image'
      /** base64-encoded image data */
      data: string
      /** image MIME type, e.g. 'png', 'jpeg', 'gif', 'svg' */
      type?: 'png' | 'jpeg' | 'gif' | 'svg' | 'bmp' | 'webp'
      x: number; y: number; w: number; h: number
      options?: PptxGenJS.ImageProps
    }

type PresentationSlideInput = {
  background?: { color?: string; path?: string; data?: string }
  elements: PptElement[]
  notes?: string
}

type CreatePresentationInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  layout?: 'LAYOUT_4x3' | 'LAYOUT_16x9' | 'LAYOUT_16x10' | 'LAYOUT_WIDE'
  rtlMode?: boolean
  theme?: PptxGenJS.ThemeProps
  slides: PresentationSlideInput[]
  overwrite?: boolean
}

// ─────────────────────────────────────────────
// Excel types
// ─────────────────────────────────────────────

type ExcelFont = {
  name?: string
  size?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean | 'none' | 'single' | 'double' | 'singleAccounting' | 'doubleAccounting'
  strike?: boolean
  color?: string   // ARGB hex e.g. 'FFFF0000'
}

type ExcelFill =
  | { type: 'pattern'; pattern?: string; fgColor?: string; bgColor?: string }
  | { type: 'gradient'; gradient?: 'angle' | 'path'; degree?: number; stops?: Array<{ position: number; color: string }> }

type ExcelBorderSide = {
  style?: 'thin' | 'dotted' | 'hair' | 'medium' | 'double' | 'thick' | 'dashed' | 'dashDot' | 'dashDotDot' | 'slantDashDot' | 'mediumDashed' | 'mediumDashDotDot' | 'mediumDashDot'
  color?: string   // ARGB hex
}

type ExcelBorders = {
  top?: ExcelBorderSide
  left?: ExcelBorderSide
  bottom?: ExcelBorderSide
  right?: ExcelBorderSide
}

type ExcelAlignment = {
  horizontal?: 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed'
  vertical?: 'top' | 'middle' | 'bottom' | 'distributed' | 'justify'
  wrapText?: boolean
  shrinkToFit?: boolean
  indent?: number
  textRotation?: number
}

type ExcelCellInput =
  | string | number | boolean | null
  | {
      value?: string | number | boolean | null
      /** ISO 8601 datetime string, converted to an Excel date cell value */
      dateValue?: string
      /** formula string without leading =, e.g. "SUM(A1:A5)" */
      formula?: string
      /** Number format string, e.g. '#,##0.00', 'yyyy-mm-dd', '"$"#,##0.00' */
      numFmt?: string
      font?: ExcelFont
      fill?: ExcelFill
      border?: ExcelBorders
      alignment?: ExcelAlignment
      /** Row height in points (applied to the row of this cell, first cell in row wins) */
      rowHeight?: number
      /** Hyperlink URL */
      link?: string
      /** Tooltip text (used together with link) */
      tooltip?: string
      /** Rich text array - overrides value when present */
      richText?: Array<{ text: string; font?: ExcelFont }>
      /** Merge: number of columns to span (merges rightward) */
      colSpan?: number
      /** Merge: number of rows to span (merges downward) */
      rowSpan?: number
    }

type ExcelColumnDef = string | {
  header: string
  key?: string
  width?: number
  style?: { numFmt?: string; font?: ExcelFont; fill?: ExcelFill; alignment?: ExcelAlignment }
}

type SpreadsheetSheetInput = {
  name: string
  columns?: ExcelColumnDef[]
  rows: ExcelCellInput[][]
  /** Freeze first N rows (default 0). Pass 1 to freeze the header row */
  freezeRows?: number
  /** Freeze first N columns (default 0) */
  freezeCols?: number
  /** Tab color ARGB hex e.g. 'FF2563EB' */
  tabColor?: string
  /** Show / hide gridlines */
  showGridLines?: boolean
}

type CreateSpreadsheetInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  sheets: SpreadsheetSheetInput[]
  overwrite?: boolean
}

// ─────────────────────────────────────────────
// Zod schemas (kept minimal — complex nested objects use z.any() + passthrough)
// ─────────────────────────────────────────────

const outputPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输出文件路径，支持相对当前工作区的路径；无扩展名时会自动补齐')

const wordTextRunSchema = z.object({
  text: z.string(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  color: z.string().optional(),
  highlight: z.string().optional(),
  fontSize: z.number().optional(),
  font: z.string().optional(),
  superScript: z.boolean().optional(),
  subScript: z.boolean().optional(),
  link: z.string().optional(),
  break: z.number().optional(),
})

const wordTableCellSchema = z.object({
  text: z.string().optional(),
  runs: z.array(wordTextRunSchema).optional(),
  bold: z.boolean().optional(),
  color: z.string().optional(),
  bgColor: z.string().optional(),
  align: z.enum(['left', 'center', 'right', 'justify']).optional(),
  verticalAlign: z.enum(['top', 'center', 'bottom']).optional(),
  columnSpan: z.number().int().positive().optional(),
  rowSpan: z.number().int().positive().optional(),
})

const wordBlockSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('heading'),
    text: z.string().min(1).max(500),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    color: z.string().optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
  }),
  z.object({
    kind: z.literal('paragraph'),
    text: z.string().max(20_000).optional(),
    runs: z.array(wordTextRunSchema).optional(),
    align: z.enum(['left', 'center', 'right', 'justify']).optional(),
    spaceBefore: z.number().optional(),
    spaceAfter: z.number().optional(),
    indent: z.number().optional(),
  }),
  z.object({
    kind: z.literal('bullets'),
    items: z.array(
      z.union([
        z.string().min(1).max(1000),
        z.object({
          text: z.string(),
          runs: z.array(wordTextRunSchema).optional(),
          level: z.number().int().min(0).max(8).optional(),
        }),
      ])
    ).min(1).max(200),
  }),
  z.object({
    kind: z.literal('table'),
    rows: z.array(z.array(wordTableCellSchema).min(1).max(30)).min(1).max(500),
    header: z.boolean().optional(),
    headerBgColor: z.string().optional(),
    borderColor: z.string().optional(),
    widthPct: z.number().min(10).max(100).optional(),
  }),
  z.object({
    kind: z.literal('pageBreak'),
  }),
])

const createWordDocumentSchema = z.object({
  cwd: z.string().optional(),
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  author: z.string().min(1).max(120).optional(),
  blocks: z.array(wordBlockSchema).min(1).max(500),
  overwrite: z.boolean().optional(),
})

// PPT: slides contain elements with free-form options objects
const pptTextPropsSchema = z.object({
  text: z.string(),
  options: z.record(z.string(), z.any()).optional(),
})

const pptElementSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    value: z.union([z.string(), z.array(pptTextPropsSchema)]),
    x: z.number(), y: z.number(), w: z.number(), h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
  z.object({
    kind: z.literal('table'),
    rows: z.array(z.array(z.any())).min(1),
    x: z.number(), y: z.number(), w: z.number(), h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
  z.object({
    kind: z.literal('shape'),
    shape: z.string(),
    x: z.number(), y: z.number(), w: z.number(), h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
  z.object({
    kind: z.literal('image'),
    data: z.string(),
    type: z.enum(['png', 'jpeg', 'gif', 'svg', 'bmp', 'webp']).optional(),
    x: z.number(), y: z.number(), w: z.number(), h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
])

const createPresentationSchema = z.object({
  cwd: z.string().optional(),
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  author: z.string().min(1).max(120).optional(),
  layout: z.enum(['LAYOUT_4x3', 'LAYOUT_16x9', 'LAYOUT_16x10', 'LAYOUT_WIDE']).optional(),
  rtlMode: z.boolean().optional(),
  theme: z.record(z.string(), z.any()).optional(),
  slides: z.array(
    z.object({
      background: z.record(z.string(), z.any()).optional(),
      elements: z.array(pptElementSchema).max(200),
      notes: z.string().optional(),
    })
  ).min(1).max(200),
  overwrite: z.boolean().optional(),
})

// Excel: cells can be primitives or rich objects
const excelFontSchema = z.object({
  name: z.string().optional(),
  size: z.number().optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.union([z.boolean(), z.string()]).optional(),
  strike: z.boolean().optional(),
  color: z.string().optional(),
}).optional()

const excelFillSchema = z.record(z.string(), z.any()).optional()
const excelBorderSchema = z.record(z.string(), z.any()).optional()
const excelAlignmentSchema = z.record(z.string(), z.any()).optional()

const excelRichTextItemSchema = z.object({
  text: z.string(),
  font: excelFontSchema,
})

const excelCellObjectSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  dateValue: z.string().datetime().optional(),
  formula: z.string().optional(),
  numFmt: z.string().optional(),
  font: excelFontSchema,
  fill: excelFillSchema,
  border: excelBorderSchema,
  alignment: excelAlignmentSchema,
  rowHeight: z.number().optional(),
  link: z.string().optional(),
  tooltip: z.string().optional(),
  richText: z.array(excelRichTextItemSchema).optional(),
  colSpan: z.number().int().positive().optional(),
  rowSpan: z.number().int().positive().optional(),
})

const excelCellSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  excelCellObjectSchema,
])

const excelColumnDefSchema = z.union([
  z.string(),
  z.object({
    header: z.string(),
    key: z.string().optional(),
    width: z.number().optional(),
    style: z.record(z.string(), z.any()).optional(),
  }),
])

const createSpreadsheetSchema = z.object({
  cwd: z.string().optional(),
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  author: z.string().min(1).max(120).optional(),
  sheets: z.array(
    z.object({
      name: z.string().min(1).max(31),
      columns: z.array(excelColumnDefSchema).optional(),
      rows: z.array(z.array(excelCellSchema).max(1000)).min(1).max(100_000),
      freezeRows: z.number().int().min(0).optional(),
      freezeCols: z.number().int().min(0).optional(),
      tabColor: z.string().optional(),
      showGridLines: z.boolean().optional(),
    })
  ).min(1).max(100),
  overwrite: z.boolean().optional(),
})

// ─────────────────────────────────────────────
// Shared helpers
// ─────────────────────────────────────────────

function toolRequiresWorkspace(ctx: ToolContext): boolean {
  return ctx.hasWorkspaceRoot()
}

async function runWithDirectory<T>(
  ctx: OfficeToolContext,
  cwd: string | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (!cwd) return action()
  return ctx.workspace.runInDirectory(cwd, action)
}

function normalizeExtensionPath(rootPath: string, outputPath: string, extension: string): string {
  const trimmedPath = outputPath.trim()
  if (!trimmedPath) throw new AppError('VALIDATION', '输出路径不能为空。')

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
      (s) => isInternalWorkspaceEntryName(s) || isInternalWorkspaceDirectoryName(s)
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
  return { path: resolvedPath, created: !existing }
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
  return { path: prepared.path, bytes: fileStats.size, created: prepared.created, changed: true, kind }
}

// ─────────────────────────────────────────────
// Word helpers
// ─────────────────────────────────────────────

function buildTextRun(run: WordTextRun): TextRun | ExternalHyperlink {
  const opts: IRunOptions = {
    text: run.text,
    bold: run.bold,
    italics: run.italic,
    strike: run.strike,
    color: run.color,
    highlight: run.highlight,
    size: run.fontSize,
    font: run.font ? { name: run.font } : undefined,
    superScript: run.superScript,
    subScript: run.subScript,
    break: run.break,
  }
  const runOpts: IRunOptions = run.underline
    ? { ...opts, underline: { type: UnderlineType.SINGLE } }
    : opts
  if (run.link) {
    return new ExternalHyperlink({
      link: run.link,
      children: [new TextRun({ ...runOpts, style: 'Hyperlink' })],
    })
  }
  return new TextRun(runOpts)
}

function buildParagraphChildren(
  text?: string,
  runs?: WordTextRun[]
): Array<TextRun | ExternalHyperlink> {
  if (runs?.length) return runs.map(buildTextRun)
  if (text) return [new TextRun({ text })]
  return [new TextRun({ text: '' })]
}

function alignToDocx(align?: string): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  if (!align) return undefined
  const map: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justify: AlignmentType.BOTH,
  }
  return map[align]
}

function buildWordTableCell(cell: WordTableCellInput, isHeader: boolean, headerBgColor?: string): TableCell {
  const cellOpts: ITableCellOptions = {
    children: [
      new Paragraph({
        alignment: alignToDocx(cell.align),
        children: cell.runs?.length
          ? cell.runs.map(buildTextRun)
          : [new TextRun({ text: cell.text ?? '', bold: cell.bold ?? isHeader, color: cell.color })],
      }),
    ],
    columnSpan: cell.columnSpan,
    rowSpan: cell.rowSpan,
    verticalAlign: cell.verticalAlign === 'top'
      ? VerticalAlign.TOP
      : cell.verticalAlign === 'bottom'
        ? VerticalAlign.BOTTOM
        : cell.verticalAlign === 'center'
          ? VerticalAlign.CENTER
          : undefined,
  }

  const bg = cell.bgColor ?? (isHeader ? headerBgColor : undefined)

  return new TableCell({
    ...cellOpts,
    ...(bg ? { shading: { type: ShadingType.SOLID, fill: bg, color: bg } } : {}),
  })
}

function buildWordTable(block: Extract<WordBlock, { kind: 'table' }>): Table {
  return new Table({
    width: { size: block.widthPct ?? 100, type: WidthType.PERCENTAGE },
    rows: block.rows.map((row, rowIndex) =>
      new TableRow({
        children: row.map((cell) =>
          buildWordTableCell(cell, block.header === true && rowIndex === 0, block.headerBgColor)
        ),
      })
    ),
  })
}

function buildWordChildren(input: CreateWordDocumentInput): FileChild[] {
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
      case 'heading': {
        const paraOpts: IParagraphOptions = {
          text: block.color ? undefined : block.text,
          heading:
            block.level === 3
              ? HeadingLevel.HEADING_3
              : block.level === 2
                ? HeadingLevel.HEADING_2
                : HeadingLevel.HEADING_1,
          alignment: alignToDocx(block.align),
          spacing: { before: 120, after: 160 },
        }
        if (block.color) {
          children.push(
            new Paragraph({
              heading:
                block.level === 3
                  ? HeadingLevel.HEADING_3
                  : block.level === 2
                    ? HeadingLevel.HEADING_2
                    : HeadingLevel.HEADING_1,
              alignment: alignToDocx(block.align),
              spacing: { before: 120, after: 160 },
              children: [new TextRun({ text: block.text, color: block.color, bold: true })],
            })
          )
        } else {
          children.push(new Paragraph(paraOpts))
        }
        break
      }

      case 'paragraph': {
        // Split on newlines — each line becomes its own Paragraph
        if (!block.runs?.length && block.text) {
          const lines = block.text.split(/\r?\n/)
          for (const line of lines) {
            children.push(
              new Paragraph({
                alignment: alignToDocx(block.align),
                spacing: {
                  before: block.spaceBefore,
                  after: block.spaceAfter ?? 160,
                },
                indent: block.indent ? { left: block.indent } : undefined,
                children: [new TextRun({ text: line })],
              })
            )
          }
        } else {
          children.push(
            new Paragraph({
              alignment: alignToDocx(block.align),
              spacing: {
                before: block.spaceBefore,
                after: block.spaceAfter ?? 160,
              },
              indent: block.indent ? { left: block.indent } : undefined,
              children: buildParagraphChildren(block.text, block.runs),
            })
          )
        }
        break
      }

      case 'bullets': {
        for (const item of block.items) {
          if (typeof item === 'string') {
            children.push(
              new Paragraph({
                text: item,
                bullet: { level: 0 },
                spacing: { after: 80 },
              })
            )
          } else {
            children.push(
              new Paragraph({
                bullet: { level: item.level ?? 0 },
                spacing: { after: 80 },
                children: item.runs?.length
                  ? item.runs.map(buildTextRun)
                  : [new TextRun({ text: item.text })],
              })
            )
          }
        }
        break
      }

      case 'table':
        children.push(buildWordTable(block))
        break

      case 'pageBreak':
        children.push(new Paragraph({ pageBreakBefore: true, text: '' }))
        break
    }
  }

  return children
}

const createWordDocument: VelaTool<CreateWordDocumentInput> = {
  description:
    '生成 .docx Word 文档。支持富文本 runs（颜色/字体/粗斜体/下划线/链接）、多级标题、项目符号、表格（含单元格样式/合并/背景色）、分页符。直接输出到当前工作区。',
  schema: createWordDocumentSchema as z.ZodType<CreateWordDocumentInput>,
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
        sections: [{ children: buildWordChildren(input) }],
      })
      const buffer = await Packer.toBuffer(document)
      return writeOfficeBuffer(output, buffer, 'docx')
    })
  },
}

// ─────────────────────────────────────────────
// PPT helpers
// ─────────────────────────────────────────────

function addSlideElements(slide: PptxGenJS.Slide, elements: PptElement[]): void {
  for (const el of elements) {
    switch (el.kind) {
      case 'text': {
        const textValue = typeof el.value === 'string'
          ? el.value
          : (el.value as PptTextProps[]).map((p) => ({ text: p.text, options: p.options ?? {} }))
        slide.addText(textValue as Parameters<typeof slide.addText>[0], {
          x: el.x, y: el.y, w: el.w, h: el.h,
          ...(el.options ?? {}),
        })
        break
      }
      case 'table':
        slide.addTable(el.rows as Parameters<typeof slide.addTable>[0], {
          x: el.x, y: el.y, w: el.w, h: el.h,
          ...(el.options ?? {}),
        })
        break
      case 'shape':
        slide.addShape(el.shape as Parameters<typeof slide.addShape>[0], {
          x: el.x, y: el.y, w: el.w, h: el.h,
          ...(el.options ?? {}),
        })
        break
      case 'image':
        slide.addImage({
          data: `data:image/${el.type ?? 'png'};base64,${el.data}`,
          x: el.x, y: el.y, w: el.w, h: el.h,
          ...(el.options ?? {}),
        })
        break
    }
  }
}

const createPresentation: VelaTool<CreatePresentationInput> = {
  description:
    '生成 .pptx PowerPoint 演示文稿。每张幻灯片通过 elements[] 自由放置 text/table/shape/image 元素，完整控制 x/y/w/h 坐标及所有样式属性（字体/颜色/填充/边框/对齐等）。支持自定义布局、主题字体、RTL 模式。',
  schema: createPresentationSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pptx', input.overwrite)
      const pptx = new PptxGenJS()
      pptx.layout = input.layout ?? 'LAYOUT_WIDE'
      pptx.author = input.author ?? 'VelarOS'
      pptx.company = 'VelarOS'
      pptx.title = input.title ?? output.path
      pptx.subject = input.title ?? 'Generated presentation'
      if (input.rtlMode !== undefined) pptx.rtlMode = input.rtlMode
      if (input.theme) pptx.theme = input.theme as PptxGenJS.ThemeProps

      for (const slideInput of input.slides) {
        const slide = pptx.addSlide()
        if (slideInput.background) {
          slide.background = slideInput.background as PptxGenJS.BackgroundProps
        }
        addSlideElements(slide, slideInput.elements)
        if (slideInput.notes) {
          slide.addNotes(slideInput.notes)
        }
      }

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

// ─────────────────────────────────────────────
// Excel helpers
// ─────────────────────────────────────────────

function normalizeSheetName(name: string, index: number): string {
  const cleaned = name.replaceAll(/[*?:/\\[\]]/g, '-').trim()
  return (cleaned || `Sheet ${index + 1}`).slice(0, 31)
}

function toArgbColor(hex: string): string {
  // Accept 6-digit or 8-digit hex; prepend FF alpha if needed
  return hex.length === 6 ? `FF${hex.toUpperCase()}` : hex.toUpperCase()
}

function applyExcelFont(target: { font?: object }, font?: ExcelFont): void {
  if (!font) return
  target.font = {
    name: font.name,
    size: font.size,
    bold: font.bold,
    italic: font.italic,
    underline: font.underline,
    strike: font.strike,
    color: font.color ? { argb: toArgbColor(font.color) } : undefined,
  }
}

function applyExcelFill(target: { fill?: object }, fill?: ExcelFill): void {
  if (!fill) return
  if (fill.type === 'gradient') {
    target.fill = {
      type: 'gradient',
      gradient: fill.gradient ?? 'angle',
      degree: fill.degree ?? 0,
      stops: fill.stops?.map((s) => ({ position: s.position, color: { argb: toArgbColor(s.color) } })) ?? [],
    }
  } else {
    target.fill = {
      type: 'pattern',
      pattern: (fill as { type: 'pattern'; pattern?: string }).pattern ?? 'solid',
      fgColor: (fill as { fgColor?: string }).fgColor
        ? { argb: toArgbColor((fill as { fgColor?: string }).fgColor!) }
        : undefined,
      bgColor: (fill as { bgColor?: string }).bgColor
        ? { argb: toArgbColor((fill as { bgColor?: string }).bgColor!) }
        : undefined,
    }
  }
}

function applyExcelBorder(target: { border?: object }, border?: ExcelBorders): void {
  if (!border) return
  const side = (b?: ExcelBorderSide): object | undefined =>
    b ? { style: b.style ?? 'thin', color: b.color ? { argb: toArgbColor(b.color) } : undefined } : undefined
  target.border = {
    top: side(border.top),
    left: side(border.left),
    bottom: side(border.bottom),
    right: side(border.right),
  }
}

function applyExcelAlignment(target: { alignment?: object }, alignment?: ExcelAlignment): void {
  if (!alignment) return
  target.alignment = alignment
}

type ExcelCellBuildResult = {
  excelValue: CellValue
  cellStyle: object
  rowHeight?: number
  link?: { hyperlink: string; tooltip?: string }
  richText?: Array<{ text: string; font?: object }>
  colSpan?: number
  rowSpan?: number
}

function buildExcelCellValue(
  cell: ExcelCellInput
): ExcelCellBuildResult {
  if (cell === null || typeof cell !== 'object') {
    // Primitive: string with leading = is a formula
    if (typeof cell === 'string' && cell.startsWith('=') && cell.length > 1) {
      return { excelValue: { formula: cell.slice(1) }, cellStyle: {} }
    }
    return { excelValue: cell as CellValue, cellStyle: {} }
  }

  const obj = cell as Exclude<ExcelCellInput, string | number | boolean | null>
  const cellStyle: Record<string, unknown> = {}

  applyExcelFont(cellStyle, obj.font)
  applyExcelFill(cellStyle, obj.fill)
  applyExcelBorder(cellStyle, obj.border)
  applyExcelAlignment(cellStyle, obj.alignment)
  if (obj.numFmt) cellStyle.numFmt = obj.numFmt

  let excelValue: CellValue
  if (obj.richText?.length) {
    excelValue = {
      richText: obj.richText.map((rt) => ({
        text: rt.text,
        font: rt.font
          ? {
              name: rt.font.name,
              size: rt.font.size,
              bold: rt.font.bold,
              italic: rt.font.italic,
              color: rt.font.color ? { argb: toArgbColor(rt.font.color) } : undefined,
            }
          : undefined,
      })),
    }
  } else if (obj.formula) {
    excelValue = { formula: obj.formula }
  } else if (obj.dateValue) {
    excelValue = new Date(obj.dateValue)
  } else {
    excelValue = (obj.value ?? null) as CellValue
  }

  let link: { hyperlink: string; tooltip?: string } | undefined
  if (obj.link) link = { hyperlink: obj.link, tooltip: obj.tooltip }

  return {
    excelValue,
    cellStyle,
    rowHeight: obj.rowHeight,
    link,
    colSpan: obj.colSpan,
    rowSpan: obj.rowSpan,
  }
}

function applyAutoWidths(sheet: ReturnType<Workbook['addWorksheet']>): void {
  sheet.columns.forEach((column) => {
    let maxLength = 10
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const text =
        typeof cell.value === 'object' && cell.value !== null && 'formula' in cell.value
          ? `=${String((cell.value as { formula: string }).formula)}`
          : String(cell.value ?? '')
      maxLength = Math.max(maxLength, Math.min(60, text.length + 2))
    })
    if (!column.width || column.width < maxLength) column.width = maxLength
  })
}

const createSpreadsheet: VelaTool<CreateSpreadsheetInput> = {
  description:
    '生成 .xlsx Excel 工作簿。每个单元格可传对象格式，完整控制字体/填充/边框/数字格式/对齐/富文本/超链接/合并单元格/公式。支持多工作表、冻结行列、自定义列宽、Sheet 标签颜色。',
  schema: createSpreadsheetSchema as z.ZodType<CreateSpreadsheetInput>,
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

      for (const [sheetIndex, sheetInput] of input.sheets.entries()) {
        const freezeRows = sheetInput.freezeRows ?? 0
        const freezeCols = sheetInput.freezeCols ?? 0
        const hasFreezeRows = freezeRows > 0
        const hasFreezeCols = freezeCols > 0

        const sheet = workbook.addWorksheet(normalizeSheetName(sheetInput.name, sheetIndex), {
          views: hasFreezeRows || hasFreezeCols
            ? [{ state: 'frozen', xSplit: hasFreezeCols ? freezeCols : 0, ySplit: hasFreezeRows ? freezeRows : 0 }]
            : undefined,
          properties: sheetInput.tabColor ? { tabColor: { argb: toArgbColor(sheetInput.tabColor) } } : undefined,
        })

        // Column definitions
        if (sheetInput.columns?.length) {
          sheet.columns = sheetInput.columns.map((col) => {
            if (typeof col === 'string') return { header: col }
            return {
              header: col.header,
              key: col.key,
              width: col.width,
              style: col.style as object,
            }
          })
        }

        // Rows
        for (const rowData of sheetInput.rows) {
          const excelRow = sheet.addRow([])
          let firstRowHeight: number | undefined

          // Track merge regions
          const mergeOps: Array<{ startCol: number; colSpan: number; rowSpan: number; rowNum: number }> = []

          for (let colIdx = 0; colIdx < rowData.length; colIdx++) {
            const cellInput = rowData[colIdx]!
            const cell = excelRow.getCell(colIdx + 1)
            const { excelValue, cellStyle, rowHeight, link, colSpan, rowSpan } =
              buildExcelCellValue(cellInput)

            cell.value = excelValue
            if (link) cell.value = { text: String(excelValue ?? ''), hyperlink: link.hyperlink, tooltip: link.tooltip } as CellHyperlinkValue
            Object.assign(cell, cellStyle)

            if (rowHeight !== undefined && firstRowHeight === undefined) {
              firstRowHeight = rowHeight
            }

            if (colSpan && colSpan > 1 || rowSpan && rowSpan > 1) {
              mergeOps.push({ startCol: colIdx + 1, colSpan: colSpan ?? 1, rowSpan: rowSpan ?? 1, rowNum: excelRow.number })
            }
          }

          if (firstRowHeight) excelRow.height = firstRowHeight

          // Apply merges
          for (const m of mergeOps) {
            const endCol = m.startCol + m.colSpan - 1
            const endRow = m.rowNum + m.rowSpan - 1
            sheet.mergeCells(m.rowNum, m.startCol, endRow, endCol)
          }
        }

        // Auto-fit widths for columns that don't have explicit width
        applyAutoWidths(sheet)
      }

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
