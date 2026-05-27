/**
 * pdfTools.ts
 *
 * PDF 相关工具集合：
 *   - convertWordToPdf  — Word → PDF（依赖 LibreOffice）
 *   - convertPdfToWord  — PDF 文本提取 → Word
 *   - createLatexPdf    — LaTeX 源码编译 → PDF
 *   - editPdfDocument   — PDF 页面操作/文字水印/元数据
 *
 * 依赖：officeShared（共享类型 + 路径/系统辅助）
 */
import { readFile } from 'node:fs/promises'

import { degrees, PDFDocument, type PDFPage, type RGB, rgb, StandardFonts } from 'pdf-lib'
import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type { SystemCommandResult, SystemEnvironmentCommandAvailability } from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import {
  basename,
  buildMissingSystemToolResult,
  buildWorkspaceMutationSkippedResult,
  cleanupNormalizedWordInput,
  commandExecutable,
  copyOfficeOutput,
  createBrowserOnlineAlternative,
  createCommandFailureResult,
  dirname,
  extname,
  findAvailableCommand,
  findGeneratedPdf,
  join,
  mkdtemp,
  normalizeWordInputToDocx,
  OfficeDocumentProcessCapability,
  OfficeDocumentWriteCapability,
  type OfficeToolContext,
  outputPathSchema,
  prepareOfficeOutputPath,
  requireFromOfficeModule,
  resolveLibreOfficeCommand,
  resolveOfficeInputPath,
  resolveOfficeInputPathWithExtensions,
  rm,
  runOfficeSystemCommand,
  runWithDirectory,
  tmpdir,
  toolRequiresWorkspace,
  type VelaTool,
  writeFile,
  writeOfficeBuffer,
} from './officeShared'
import { buildWordChildren } from './wordTool'

const log = logRuntime.tag('PdfTools')

// ─── Lazy import helper ────────────────────────────────────────────────────────
// pdfjs-dist is large; only import when actually needed.
// pdfjs-dist 体积较大且依赖浏览器全局对象，因此只在 PDF 文本提取时按需加载。
type PdfjsModule = any

// pdfjs 在 Node 环境里会访问这些浏览器图形对象；缺失时由 @napi-rs/canvas 补齐。
type PdfjsNodeGlobals = {
  DOMMatrix?: unknown
  ImageData?: unknown
  Path2D?: unknown
}

// 确保 Node 进程拥有 pdfjs 需要的 DOMMatrix/ImageData/Path2D 全局对象。
/**
 * Minimal DOMMatrix stub — covers all pdfjs text-extraction code paths.
 */
function makeDOMMatrixStub() {
  return class DOMMatrixStub {
    a = 1
    b = 0
    c = 0
    d = 1
    e = 0
    f = 0
    m11 = 1
    m12 = 0
    m13 = 0
    m14 = 0
    m21 = 0
    m22 = 1
    m23 = 0
    m24 = 0
    m31 = 0
    m32 = 0
    m33 = 1
    m34 = 0
    m41 = 0
    m42 = 0
    m43 = 0
    m44 = 1
    is2D = true
    isIdentity = true
    constructor(_init?: unknown) {}
    public multiply(_m: unknown) {
      return new DOMMatrixStub()
    }
    public inverse() {
      return new DOMMatrixStub()
    }
    public transformPoint(p?: unknown) {
      return p ?? { x: 0, y: 0, w: 0 }
    }
    public translate(_x?: number, _y?: number) {
      return new DOMMatrixStub()
    }
    public scale(_x?: number, _y?: number) {
      return new DOMMatrixStub()
    }
    public rotate(_r?: number) {
      return new DOMMatrixStub()
    }
    public static fromMatrix(_m?: unknown) {
      return new DOMMatrixStub()
    }
    public static fromFloat32Array(_a: Float32Array) {
      return new DOMMatrixStub()
    }
    public static fromFloat64Array(_a: Float64Array) {
      return new DOMMatrixStub()
    }
  }
}

/**
 * Install the browser globals pdfjs needs when running in Node.
 *
 * Strategy:
 * 1. Apply lightweight inline stubs — text extraction works without any
 *    native dependency.
 * 2. If @napi-rs/canvas is installed, upgrade with real implementations
 *    for better image-processing support.
 */
async function ensurePdfjsNodeGlobals(): Promise<void> {
  const g = globalThis as unknown as PdfjsNodeGlobals

  // Install inline stubs first (always safe, no external dependency)
  if (!g.DOMMatrix) g.DOMMatrix = makeDOMMatrixStub()
  if (!g.ImageData) {
    g.ImageData = class ImageData {
      width: number
      height: number
      data: Uint8ClampedArray
      constructor(widthOrData: number | Uint8ClampedArray, height: number) {
        if (widthOrData instanceof Uint8ClampedArray) {
          this.data = widthOrData
          this.width = height
          this.height = widthOrData.length / (4 * height)
        } else {
          this.width = widthOrData
          this.height = height
          this.data = new Uint8ClampedArray(widthOrData * height * 4)
        }
      }
    }
  }
  if (!g.Path2D) {
    g.Path2D = class Path2D {
      public moveTo(_x?: number, _y?: number) {}
      public lineTo(_x?: number, _y?: number) {}
      public closePath() {}
      public rect(_x?: number, _y?: number, _w?: number, _h?: number) {}
      public arc(_x?: number, _y?: number, _r?: number, _sa?: number, _ea?: number) {}
      public addPath(_p?: unknown) {}
    }
  }

  // Optionally upgrade to @napi-rs/canvas if installed
  try {
    const canvas = (await import('@napi-rs/canvas')) as {
      DOMMatrix?: unknown
      ImageData?: unknown
      Path2D?: unknown
    }
    if (canvas.DOMMatrix) g.DOMMatrix = canvas.DOMMatrix
    if (canvas.ImageData) g.ImageData = canvas.ImageData
    if (canvas.Path2D) g.Path2D = canvas.Path2D
  } catch (error) {
    log.debug('加载可选 canvas 依赖失败，使用 PDF 文本提取兜底全局对象', {
      error: String(error),
    })
  }
}

// 懒加载 pdfjs，并在加载前准备好 Node 运行时的图形全局对象。
async function loadPdfjs(): Promise<PdfjsModule> {
  await ensurePdfjsNodeGlobals()
  return import('pdfjs-dist/build/pdf.mjs')
}

// ─── Types ─────────────────────────────────────────────────────────────────────

// PDF 转 Word 的输入：读取 PDF 文本，再写成 docx。
export type ConvertPdfToWordInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  title?: string
  author?: string
  maxPages?: number
  overwrite?: boolean
}

// Word 转 PDF 的输入：依赖本机 LibreOffice/soffice。
export type ConvertWordToPdfInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  overwrite?: boolean
}

// PDF 文字戳/水印配置，page 指源 PDF 页码，allPages 则应用到所有输出页。
export type PdfTextStampInput = {
  text: string
  page?: number
  allPages?: boolean
  x?: number
  y?: number
  size?: number
  color?: string
  opacity?: number
}

// 可写入 PDF 文档信息字典的元数据。
export type PdfMetadataInput = {
  title?: string
  author?: string
  subject?: string
  keywords?: string[]
}

// PDF 编辑工具输入：页面选择、删除、旋转、水印和元数据都在这里声明。
export type EditPdfDocumentInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  overwrite?: boolean
  pageSelection?: number[]
  removePages?: number[]
  rotatePages?: Array<{ page: number; degrees: 90 | 180 | 270 }>
  textStamps?: PdfTextStampInput[]
  metadata?: PdfMetadataInput
}

// 支持自动选择，也支持用户指定具体 LaTeX 编译器。
export type LatexCompiler = 'auto' | 'tectonic' | 'latexmk' | 'xelatex' | 'pdflatex'

// LaTeX 生成 PDF 的输入；源码会先落盘为 .tex，再调用系统编译器。
export type CreateLatexPdfInput = {
  cwd?: string
  outputPath: string
  sourcePath?: string
  latexSource: string
  compiler?: LatexCompiler
  runs?: number
  overwrite?: boolean
}

// ─── Zod schemas ───────────────────────────────────────────────────────────────

// PDF 输入路径 schema 会在具体执行时解析成工作区内的真实文件路径。
const inputPdfPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输入 PDF 文件路径，支持相对当前工作区的路径')

// PDF 转 Word 参数校验，maxPages 用于限制提取页数，避免超大 PDF 长时间运行。
const convertPdfToWordSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputPdfPathSchema,
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  author: z.string().min(1).max(120).optional(),
  maxPages: z.number().int().min(1).max(500).optional(),
  overwrite: z.boolean().optional(),
})

// Word 输入路径允许 .docx/.doc，后续会按扩展名补全查找。
const inputWordPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输入 Word 文件路径，支持 .docx 或 .doc，路径可相对当前工作区')

// Word 转 PDF 参数校验，只负责路径和覆盖策略，实际转换由 LibreOffice 完成。
const convertWordToPdfSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputWordPathSchema,
  outputPath: outputPathSchema,
  overwrite: z.boolean().optional(),
})

// 文字戳 schema 控制文本长度、字号、透明度和目标页范围。
const pdfTextStampSchema = z.object({
  text: z.string().min(1).max(2000),
  page: z.number().int().positive().optional(),
  allPages: z.boolean().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  size: z.number().min(4).max(96).optional(),
  color: z.string().optional(),
  opacity: z.number().min(0).max(1).optional(),
})

// PDF 编辑 schema 汇总页面操作、文字戳和元数据写入。
const editPdfDocumentSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputPdfPathSchema,
  outputPath: outputPathSchema,
  overwrite: z.boolean().optional(),
  pageSelection: z.array(z.number().int().positive()).min(1).max(1000).optional(),
  removePages: z.array(z.number().int().positive()).max(1000).optional(),
  rotatePages: z
    .array(
      z.object({
        page: z.number().int().positive(),
        degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]),
      })
    )
    .max(1000)
    .optional(),
  textStamps: z.array(pdfTextStampSchema).max(500).optional(),
  metadata: z
    .object({
      title: z.string().min(1).max(200).optional(),
      author: z.string().min(1).max(120).optional(),
      subject: z.string().min(1).max(300).optional(),
      keywords: z.array(z.string().min(1).max(80)).max(30).optional(),
    })
    .optional(),
})

// LaTeX 源文件路径可选；省略时根据 outputPath 推导出同名 .tex。
const latexSourcePathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('可选的 .tex 源文件输出路径；省略时与 PDF 同名写在同目录')

// LaTeX 生成 PDF 参数校验，同时限制源码长度和编译轮数。
const createLatexPdfSchema = z.object({
  cwd: z.string().optional(),
  outputPath: outputPathSchema,
  sourcePath: latexSourcePathSchema.optional(),
  latexSource: z
    .string()
    .min(1)
    .max(1_000_000)
    .describe('完整 LaTeX 源码，工具会写入 .tex 并编译为 PDF'),
  compiler: z.enum(['auto', 'tectonic', 'latexmk', 'xelatex', 'pdflatex']).optional(),
  runs: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe('xelatex/pdflatex 编译轮数；默认 2，latexmk/tectonic 会忽略该值'),
  overwrite: z.boolean().optional(),
})

// ─── PDF helpers ───────────────────────────────────────────────────────────────

// 将 #RRGGBB 文本转换成 pdf-lib 的 RGB；非法颜色回退到默认红色。
function parsePdfColor(input?: string): RGB {
  const hex = (input ?? 'DC2626').replace(/^#/, '').trim()
  const normalized = /^[0-9a-fA-F]{6}$/.test(hex) ? hex : 'DC2626'
  return rgb(
    Number.parseInt(normalized.slice(0, 2), 16) / 255,
    Number.parseInt(normalized.slice(2, 4), 16) / 255,
    Number.parseInt(normalized.slice(4, 6), 16) / 255
  )
}

// 根据选择页和删除页计算最终保留的源页码，页码保持 1-based 便于用户理解。
function resolvePdfPageNumbers(
  pageCount: number,
  selection?: number[],
  removePages?: number[]
): number[] {
  const removed = new Set(removePages ?? [])
  const rawPages =
    !!selection && !selection.isEmpty
      ? selection
      : Array.from({ length: pageCount }, (_, index) => index + 1)
  const pages = rawPages.filter((page) => page >= 1 && page <= pageCount && !removed.has(page))
  if (pages.isEmpty) throw new AppError('VALIDATION', 'PDF 处理后没有剩余页面。')
  return pages
}

// pdfjs 的标准字体路径从包安装位置推导，失败时交给 pdfjs 使用默认策略。
function getPdfjsStandardFontDataUrl(): string | undefined {
  try {
    const packageJsonPath = requireFromOfficeModule.resolve('pdfjs-dist/package.json')
    return `${dirname(packageJsonPath).replaceAll('\\', '/')}/standard_fonts/`
  } catch (error) {
    log.debug('解析 pdfjs 标准字体数据路径失败', { error })
    return undefined
  }
}

// 使用 pdfjs 逐页提取文本；这里保留页码，后续转 Word 时生成每页标题。
async function extractPdfTextPages(
  path: string,
  maxPages?: number
): Promise<Array<{ page: number; text: string }>> {
  const pdfjs = await loadPdfjs()
  const bytes = new Uint8Array(await readFile(path))
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useWorkerFetch: false,
    isEvalSupported: false,
    standardFontDataUrl: getPdfjsStandardFontDataUrl(),
  })
  const document = await loadingTask.promise
  const pageLimit = Math.min(document.numPages, maxPages ?? document.numPages)
  const pages: Array<{ page: number; text: string }> = []
  try {
    for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      // pdfjs 返回的是文本片段数组，这里压成单行文本，避免 Word 里出现大量碎片空白。
      const text = content.items
        .map((item: { str?: string }) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      pages.push({ page: pageNumber, text })
    }
  } finally {
    await document.destroy()
  }
  return pages
}

// 将用户传入的标题、作者、主题和关键词写入输出 PDF。
function applyPdfMetadata(document: PDFDocument, metadata?: PdfMetadataInput): void {
  if (!metadata) return
  if (metadata.title) document.setTitle(metadata.title)
  if (metadata.author) document.setAuthor(metadata.author)
  if (metadata.subject) document.setSubject(metadata.subject)
  if (!!metadata.keywords && !metadata.keywords.isEmpty) document.setKeywords(metadata.keywords)
}

// 在指定页面绘制一段文字戳，默认放在页面左下角附近。
function applyPdfTextStamp(args: {
  page: PDFPage
  stamp: PdfTextStampInput
  font: Awaited<ReturnType<PDFDocument['embedFont']>>
}): void {
  const size = args.stamp.size ?? 14
  args.page.drawText(args.stamp.text, {
    x: args.stamp.x ?? 48,
    y: args.stamp.y ?? 48,
    size,
    font: args.font,
    color: parsePdfColor(args.stamp.color),
    opacity: args.stamp.opacity ?? 0.9,
  })
}

// ─── LaTeX helpers ──────────────────────────────────────────────────────────────

// 未显式指定 sourcePath 时，默认把输出 PDF 同名路径改成 .tex。
function getDefaultLatexSourcePath(outputPath: string): string {
  const extension = extname(outputPath)
  return extension ? `${outputPath.slice(0, -extension.length)}.tex` : `${outputPath}.tex`
}

// auto 模式按偏好顺序尝试：tectonic 更独立，latexmk 更完整，然后落到 xelatex/pdflatex。
function resolveLatexCompilerCandidates(compiler?: LatexCompiler): string[] {
  switch (compiler ?? 'auto') {
    case 'tectonic':
      return ['tectonic']
    case 'latexmk':
      return ['latexmk']
    case 'xelatex':
      return ['xelatex']
    case 'pdflatex':
      return ['pdflatex']
    case 'auto':
      return ['tectonic', 'latexmk', 'xelatex', 'pdflatex']
  }
}

// 在当前系统环境中查找实际可用的 LaTeX 编译器。
async function resolveLatexCompiler(input: {
  ctx: OfficeToolContext
  compiler?: LatexCompiler
}): Promise<Nullable<SystemEnvironmentCommandAvailability>> {
  return findAvailableCommand(input.ctx, resolveLatexCompilerCandidates(input.compiler))
}

// 按不同编译器生成命令行；xelatex/pdflatex 需要多轮运行来解析引用和目录。
function buildLatexCompileCommands(input: {
  compiler: SystemEnvironmentCommandAvailability
  sourceFileName: string
  tempDir: string
  runs?: number
}): string[] {
  const executable = commandExecutable(input.compiler)
  const quotedSource = `'${input.sourceFileName}'`
  const quotedTempDir = `'${input.tempDir}'`

  switch (input.compiler.name) {
    case 'tectonic':
      return [
        [
          executable,
          '--keep-logs',
          '--keep-intermediates',
          '--outdir',
          quotedTempDir,
          quotedSource,
        ].join(' '),
      ]
    case 'latexmk':
      return [
        [
          executable,
          '-pdf',
          '-interaction=nonstopmode',
          '-halt-on-error',
          `-outdir=${quotedTempDir}`,
          quotedSource,
        ].join(' '),
      ]
    case 'xelatex':
    case 'pdflatex': {
      const runCount = input.runs ?? 2
      const command = [
        executable,
        '-interaction=nonstopmode',
        '-halt-on-error',
        `-output-directory=${quotedTempDir}`,
        quotedSource,
      ].join(' ')
      return Array.from({ length: runCount }, () => command)
    }
    default:
      return [
        [
          executable,
          '-interaction=nonstopmode',
          '-halt-on-error',
          `-output-directory=${quotedTempDir}`,
          quotedSource,
        ].join(' '),
      ]
  }
}

// 顺序执行 LaTeX 命令，遇到失败即停止，方便把失败点返回给调用方。
async function runLatexCompileCommands(input: {
  ctx: OfficeToolContext
  commands: string[]
  cwd: string
}): Promise<SystemCommandResult[]> {
  const results: SystemCommandResult[] = []
  for (const command of input.commands) {
    const result = await runOfficeSystemCommand(input.ctx, command, input.cwd, 180_000)
    results.push(result)
    if (!result.success) break
  }
  return results
}

// ─── Tool: convertWordToPdf ────────────────────────────────────────────────────

export const convertWordToPdf: VelaTool<ConvertWordToPdfInput> = {
  description: toolDescription({
    categoryId: 'office',
    description:
      '将 Word 文档（.docx/.doc）转换为 .pdf。旧版 .doc 会先在临时目录自动归一化为 .docx，再使用本机 LibreOffice/soffice headless 转换，尽量保留原文档排版；缺少 LibreOffice 时会返回安装建议。',
  }),
  schema: convertWordToPdfSchema,
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  capabilities: OfficeDocumentProcessCapability,
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: ConvertWordToPdfInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    // 转换会写出新 PDF，先走工作区授权。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: 'Word 转 PDF',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      // Word 转 PDF 依赖 LibreOffice 的 headless 转换能力。
      const libreOffice = await resolveLibreOfficeCommand(ctx)
      if (!libreOffice) {
        // 本机缺少命令时不静默失败，返回明确安装建议和线上替代方案。
        return buildMissingSystemToolResult({
          ctx,
          command: 'soffice',
          reason: '需要使用 LibreOffice headless 将 Word 文档转换为 PDF。',
          message: '当前 shell 未找到 soffice/libreoffice，暂时无法执行 Word 转 PDF。',
          alternatives: [
            createBrowserOnlineAlternative({
              zhDescription:
                '不安装本机 LibreOffice，改用 Browser Use 打开在线 Word 转 PDF 服务；上传本地文件前会先确认目标网站和隐私风险。',
              enDescription:
                'Skip local LibreOffice and use Browser Use with an online Word-to-PDF service; confirm the target site and privacy risk before uploading files.',
              zhDraft:
                '我暂时不安装 LibreOffice。请改用 Browser Use 的线上流程继续刚才的 Word 转 PDF 任务；如果需要上传本地 Word 文件到第三方网站，请先告诉我目标网站和隐私风险，等我确认后再操作。',
              enDraft:
                'I do not want to install LibreOffice right now. Please use the Browser Use online workflow for the previous Word-to-PDF task. If you need to upload my local Word file to a third-party site, tell me the target site and privacy risk first and wait for confirmation.',
            }),
          ],
        })
      }

      // 输入支持 .doc/.docx 自动补全；输出路径统一补 .pdf。
      const inputPath = await resolveOfficeInputPathWithExtensions(ctx, input.inputPath, [
        '.docx',
        '.doc',
      ])
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const normalizedWord = await normalizeWordInputToDocx({
        ctx,
        inputPath,
        libreOffice,
        timeoutMs: 180_000,
      })
      if (!normalizedWord.success) {
        if (normalizedWord.tempDir) {
          await rm(normalizedWord.tempDir, { recursive: true, force: true }).catch(() => undefined)
        }
        return createCommandFailureResult({
          outputPath: output.path,
          kind: 'pdf',
          operation: 'DOC 转 DOCX 预处理',
          commandResult: normalizedWord.commandResult,
        })
      }
      // 使用临时目录接收 LibreOffice 生成物，避免污染用户目录。
      const tempDir = await mkdtemp(join(tmpdir(), 'velaros-office-word-pdf-'))
      try {
        const normalizedInputPath = normalizedWord.input.path
        const command = [
          commandExecutable(libreOffice),
          '--headless',
          '--convert-to',
          'pdf',
          '--outdir',
          platformCompatibility.quoteShellArg(tempDir),
          platformCompatibility.quoteShellArg(normalizedInputPath),
        ].join(' ')
        const commandResult = await runOfficeSystemCommand(
          ctx,
          command,
          dirname(normalizedInputPath),
          180_000
        )
        if (!commandResult.success)
          return createCommandFailureResult({
            outputPath: output.path,
            kind: 'pdf',
            operation: 'Word 转 PDF',
            commandResult,
          })
        // LibreOffice 会按原文件名生成 PDF，所以需要从临时目录中定位实际产物。
        const generatedPdf = await findGeneratedPdf(
          tempDir,
          `${basename(normalizedInputPath, extname(normalizedInputPath))}.pdf`
        )
        if (!generatedPdf)
          throw new AppError('EXECUTION', 'Word 转 PDF 命令已结束，但没有生成 PDF 文件。')
        return {
          ...(await copyOfficeOutput(output, generatedPdf, 'pdf')),
          converter: libreOffice.name,
          normalizedInput: {
            originalPath: normalizedWord.input.originalPath,
            sourceExtension: normalizedWord.input.sourceExtension,
            convertedFromLegacyDoc: normalizedWord.input.convertedFromLegacyDoc,
            intermediateFormat: 'docx',
            converter: toNullable(normalizedWord.input.converter),
          },
          legacyConversionCommandResult: toNullable(normalizedWord.input.conversionCommandResult),
          commandResult,
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
        await cleanupNormalizedWordInput(normalizedWord.input)
      }
    })
  },
}

// ─── Tool: convertPdfToWord ────────────────────────────────────────────────────

export const convertPdfToWord: VelaTool<ConvertPdfToWordInput> = {
  description: toolDescription({
    categoryId: 'office',
    description:
      '将 PDF 中可提取的文本转换为 .docx Word 文档。适合 PDF→Word、PDF 文本提取后再编辑；扫描件或图片型 PDF 可能只得到少量文本。',
  }),
  schema: convertPdfToWordSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: OfficeDocumentWriteCapability,
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: ConvertPdfToWordInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    // 生成 docx 属于写操作，先让 workspace 做权限/路径确认。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: 'PDF 转 Word',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const inputPath = await resolveOfficeInputPath(ctx, input.inputPath, '.pdf')
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.docx', input.overwrite)
      // 先把 PDF 中可提取文本按页读出，再映射成 Word 段落块。
      const pages = await extractPdfTextPages(inputPath, input.maxPages)
      const blocks = pages.flatMap((page) => [
        { kind: 'heading' as const, text: `Page ${page.page}`, level: 2 as const },
        {
          kind: 'paragraph' as const,
          text: page.text || '(No extractable text on this page.)',
          spaceAfter: 180,
        },
      ])

      // 复用 wordTool 的 block -> docx children 构建逻辑，保持 Word 输出样式一致。
      const { Document, Packer } = await import('docx')
      const document = new Document({
        title: input.title ?? `Converted from ${input.inputPath}`,
        creator: input.author ?? 'VelarOS',
        sections: [
          {
            children: buildWordChildren({ title: input.title, blocks }),
          },
        ],
      })
      const buffer = await Packer.toBuffer(document)
      return writeOfficeBuffer(output, buffer, 'docx')
    })
  },
}

// ─── Tool: createLatexPdf ──────────────────────────────────────────────────────

export const createLatexPdf: VelaTool<CreateLatexPdfInput> = {
  description: toolDescription({
    categoryId: 'office',
    description:
      '编写 LaTeX 源码并输出 PDF。工具会把 latexSource 写入 .tex，然后使用 tectonic/latexmk/xelatex/pdflatex 编译成 .pdf；适合论文、数学公式、严肃排版和需要 LaTeX 的 PDF 产物。',
  }),
  schema: createLatexPdfSchema,
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  capabilities: OfficeDocumentProcessCapability,
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: CreateLatexPdfInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    // LaTeX 工具至少会写入 .tex，编译成功时还会写入 PDF，因此先请求写权限。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: 'LaTeX 生成 PDF',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      // 根据用户指定或 auto 策略查找本机可用编译器。
      const compiler = await resolveLatexCompiler({ ctx, compiler: input.compiler })
      if (!compiler) {
        const requestedCommand =
          input.compiler && input.compiler !== 'auto' ? input.compiler : 'tectonic'
        // 没有编译器时返回结构化缺失工具结果，包含可执行的替代方案描述。
        return buildMissingSystemToolResult({
          ctx,
          command: requestedCommand,
          reason: '需要 LaTeX 编译器将模型编写的 .tex 源码转换为 PDF。',
          message: '当前 shell 未找到可用的 LaTeX 编译器，暂时无法生成 PDF。',
          alternatives: [
            createBrowserOnlineAlternative({
              zhDescription:
                '不安装本机 LaTeX 编译器，改用 Browser Use 打开在线 LaTeX 编译服务；粘贴源码或上传文件前会先确认目标网站和隐私风险。',
              enDescription:
                'Skip local LaTeX tooling and use Browser Use with an online LaTeX compiler; confirm the target site and privacy risk before pasting source or uploading files.',
              zhDraft:
                '我暂时不安装 LaTeX 编译器。请改用 Browser Use 的线上流程继续刚才的 LaTeX 转 PDF 任务；如果需要把 LaTeX 源码粘贴或上传到第三方网站，请先告诉我目标网站和隐私风险，等我确认后再操作。',
              enDraft:
                'I do not want to install a LaTeX compiler right now. Please use the Browser Use online workflow for the previous LaTeX-to-PDF task. If you need to paste or upload LaTeX source to a third-party site, tell me the target site and privacy risk first and wait for confirmation.',
            }),
          ],
        })
      }

      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const source = await prepareOfficeOutputPath(
        ctx,
        input.sourcePath ?? getDefaultLatexSourcePath(input.outputPath),
        '.tex',
        input.overwrite
      )
      // 先把源码写到用户可见的位置；即使后续编译失败，也能保留可修复的 .tex 文件。
      await writeFile(source.path, input.latexSource, 'utf8')

      const tempDir = await mkdtemp(join(tmpdir(), 'velaros-office-latex-pdf-'))
      try {
        // 编译产物写入临时目录，成功后再复制到目标路径。
        const commands = buildLatexCompileCommands({
          compiler,
          sourceFileName: basename(source.path),
          tempDir,
          runs: input.runs,
        })
        const commandResults = await runLatexCompileCommands({
          ctx,
          commands,
          cwd: dirname(source.path),
        })
        const lastResult = commandResults.at(-1)
        if (!lastResult?.success) {
          // 编译失败时报告结果，但不删除已写出的源码，方便用户继续排查。
          return {
            changed: true,
            pdfCreated: false,
            kind: 'pdf',
            sourcePath: source.path,
            outputPath: output.path,
            compiler: compiler.name,
            commandResults,
            message:
              'LaTeX 源码已写入，但 PDF 编译失败；请查看 stdout/stderr 后修正源码或换用编译器。',
          }
        }
        // 不同编译器都应在临时目录生成同名 PDF，这里统一查找。
        const generatedPdf = await findGeneratedPdf(
          tempDir,
          `${basename(source.path, extname(source.path))}.pdf`
        )
        if (!generatedPdf)
          throw new AppError('EXECUTION', 'LaTeX 编译命令已结束，但没有生成 PDF 文件。')
        return {
          ...(await copyOfficeOutput(output, generatedPdf, 'pdf')),
          sourcePath: source.path,
          sourceCreated: source.created,
          compiler: compiler.name,
          commandResults,
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
      }
    })
  },
}

// ─── Tool: editPdfDocument ─────────────────────────────────────────────────────

export const editPdfDocument: VelaTool<EditPdfDocumentInput> = {
  description: toolDescription({
    categoryId: 'office',
    description:
      '直接修改现有 PDF：复制/拆分/重排页面、删除页面、旋转页面、添加文字水印或标注、修改元数据，并输出为新的 .pdf。',
  }),
  schema: editPdfDocumentSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: OfficeDocumentWriteCapability,
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: EditPdfDocumentInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    // 编辑 PDF 会创建新的输出文件，先进行工作区写入授权。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '编辑 PDF',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const inputPath = await resolveOfficeInputPath(ctx, input.inputPath, '.pdf')
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const sourceDocument = await PDFDocument.load(await readFile(inputPath))
      const outputDocument = await PDFDocument.create()
      // 先根据选择/删除规则确定要复制的源页码，再按顺序复制到新文档。
      const sourcePageNumbers = resolvePdfPageNumbers(
        sourceDocument.getPageCount(),
        input.pageSelection,
        input.removePages
      )
      const copiedPages = await outputDocument.copyPages(
        sourceDocument,
        sourcePageNumbers.map((page) => page - 1)
      )

      copiedPages.forEach((page) => outputDocument.addPage(page))
      // 元数据写在输出文档上，不改动原始 PDF。
      applyPdfMetadata(outputDocument, input.metadata)

      // 旋转配置按源页码索引，确保 pageSelection 重排后仍能命中原页。
      const rotateBySourcePage = new Map(
        (input.rotatePages ?? []).map((entry) => [entry.page, entry.degrees] as const)
      )
      const font = await outputDocument.embedFont(StandardFonts.Helvetica)
      const outputPages = outputDocument.getPages()

      outputPages.forEach((page, index) => {
        const sourcePageNumber = sourcePageNumbers[index] ?? index + 1
        const rotation = rotateBySourcePage.get(sourcePageNumber)
        if (rotation) page.setRotation(degrees(rotation))
        for (const stamp of input.textStamps ?? []) {
          // 文字戳既可以作用到所有页，也可以按源 PDF 页码匹配到某一页。
          if (
            stamp.allPages ||
            stamp.page === sourcePageNumber ||
            (!stamp.page && !stamp.allPages)
          ) {
            applyPdfTextStamp({ page, stamp, font })
          }
        }
      })

      // 保存新文档并走统一的 Office 文件写入返回结构。
      const buffer = await outputDocument.save()
      return writeOfficeBuffer(output, Buffer.from(buffer), 'pdf')
    })
  },
}
