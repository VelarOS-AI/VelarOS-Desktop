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
import { degrees, PDFDocument, rgb, StandardFonts, type PDFPage, type RGB } from 'pdf-lib'
import { z } from 'zod'
import { AppError } from '@shared/error'
import type { SystemCommandResult, SystemEnvironmentCommandAvailability } from '@shared/types'
import {
  type OfficeToolContext,
  type VelaTool,
  basename,
  buildMissingSystemToolResult,
  buildWorkspaceMutationSkippedResult,
  commandExecutable,
  copyOfficeOutput,
  createBrowserOnlineAlternative,
  createCommandFailureResult,
  dirname,
  extname,
  findAvailableCommand,
  findGeneratedPdf,
  getFileStats,
  join,
  mkdir,
  mkdtemp,
  outputPathSchema,
  prepareOfficeOutputPath,
  requireFromOfficeModule,
  resolveOfficeInputPath,
  resolveOfficeInputPathWithExtensions,
  rm,
  runOfficeSystemCommand,
  runWithDirectory,
  toolRequiresWorkspace,
  tmpdir,
  writeFile,
  writeOfficeBuffer,
} from './officeShared'
import { buildWordChildren, type CreateWordDocumentInput } from './wordTool'

// ─── Lazy import helper ────────────────────────────────────────────────────────
// pdfjs-dist is large; only import when actually needed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PdfjsModule = any

type PdfjsNodeGlobals = typeof globalThis & {
  DOMMatrix?: unknown
  ImageData?: unknown
  Path2D?: unknown
}

type PdfjsNodeCanvasModule = {
  DOMMatrix?: unknown
  ImageData?: unknown
  Path2D?: unknown
}

async function ensurePdfjsNodeGlobals(): Promise<void> {
  const globalScope = globalThis as PdfjsNodeGlobals

  if (globalScope.DOMMatrix && globalScope.ImageData && globalScope.Path2D) {
    return
  }

  const canvas = (await import('@napi-rs/canvas')) as PdfjsNodeCanvasModule
  globalScope.DOMMatrix ??= canvas.DOMMatrix
  globalScope.ImageData ??= canvas.ImageData
  globalScope.Path2D ??= canvas.Path2D
}

async function loadPdfjs(): Promise<PdfjsModule> {
  await ensurePdfjsNodeGlobals()
  return import('pdfjs-dist/build/pdf.mjs')
}

// ─── Types ─────────────────────────────────────────────────────────────────────

export type ConvertPdfToWordInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  title?: string
  author?: string
  maxPages?: number
  overwrite?: boolean
}

export type ConvertWordToPdfInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  overwrite?: boolean
}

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

export type PdfMetadataInput = {
  title?: string
  author?: string
  subject?: string
  keywords?: string[]
}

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

export type LatexCompiler = 'auto' | 'tectonic' | 'latexmk' | 'xelatex' | 'pdflatex'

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

const inputPdfPathSchema = z.string().min(1).max(1200).describe('输入 PDF 文件路径，支持相对当前工作区的路径')

const convertPdfToWordSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputPdfPathSchema,
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  author: z.string().min(1).max(120).optional(),
  maxPages: z.number().int().min(1).max(500).optional(),
  overwrite: z.boolean().optional(),
})

const inputWordPathSchema = z.string().min(1).max(1200).describe('输入 Word 文件路径，支持 .docx 或 .doc，路径可相对当前工作区')

const convertWordToPdfSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputWordPathSchema,
  outputPath: outputPathSchema,
  overwrite: z.boolean().optional(),
})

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

const editPdfDocumentSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputPdfPathSchema,
  outputPath: outputPathSchema,
  overwrite: z.boolean().optional(),
  pageSelection: z.array(z.number().int().positive()).min(1).max(1000).optional(),
  removePages: z.array(z.number().int().positive()).max(1000).optional(),
  rotatePages: z.array(z.object({ page: z.number().int().positive(), degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]) })).max(1000).optional(),
  textStamps: z.array(pdfTextStampSchema).max(500).optional(),
  metadata: z.object({ title: z.string().min(1).max(200).optional(), author: z.string().min(1).max(120).optional(), subject: z.string().min(1).max(300).optional(), keywords: z.array(z.string().min(1).max(80)).max(30).optional() }).optional(),
})

const latexSourcePathSchema = z.string().min(1).max(1200).describe('可选的 .tex 源文件输出路径；省略时与 PDF 同名写在同目录')

const createLatexPdfSchema = z.object({
  cwd: z.string().optional(),
  outputPath: outputPathSchema,
  sourcePath: latexSourcePathSchema.optional(),
  latexSource: z.string().min(1).max(1_000_000).describe('完整 LaTeX 源码，工具会写入 .tex 并编译为 PDF'),
  compiler: z.enum(['auto', 'tectonic', 'latexmk', 'xelatex', 'pdflatex']).optional(),
  runs: z.number().int().min(1).max(3).optional().describe('xelatex/pdflatex 编译轮数；默认 2，latexmk/tectonic 会忽略该值'),
  overwrite: z.boolean().optional(),
})

// ─── PDF helpers ───────────────────────────────────────────────────────────────

function parsePdfColor(input?: string): RGB {
  const hex = (input ?? 'DC2626').replace(/^#/, '').trim()
  const normalized = /^[0-9a-fA-F]{6}$/.test(hex) ? hex : 'DC2626'
  return rgb(
    Number.parseInt(normalized.slice(0, 2), 16) / 255,
    Number.parseInt(normalized.slice(2, 4), 16) / 255,
    Number.parseInt(normalized.slice(4, 6), 16) / 255
  )
}

function resolvePdfPageNumbers(pageCount: number, selection?: number[], removePages?: number[]): number[] {
  const removed = new Set(removePages ?? [])
  const rawPages = selection?.length ? selection : Array.from({ length: pageCount }, (_, index) => index + 1)
  const pages = rawPages.filter((page) => page >= 1 && page <= pageCount && !removed.has(page))
  if (!pages.length) throw new AppError('VALIDATION', 'PDF 处理后没有剩余页面。')
  return pages
}

function getPdfjsStandardFontDataUrl(): string | undefined {
  try {
    const packageJsonPath = requireFromOfficeModule.resolve('pdfjs-dist/package.json')
    return `${dirname(packageJsonPath).replaceAll('\\', '/')}/standard_fonts/`
  } catch { return undefined }
}

async function extractPdfTextPages(path: string, maxPages?: number): Promise<Array<{ page: number; text: string }>> {
  const pdfjs = await loadPdfjs()
  const bytes = new Uint8Array(await readFile(path))
  const loadingTask = pdfjs.getDocument({ data: bytes, useWorkerFetch: false, isEvalSupported: false, standardFontDataUrl: getPdfjsStandardFontDataUrl() })
  const document = await loadingTask.promise
  const pageLimit = Math.min(document.numPages, maxPages ?? document.numPages)
  const pages: Array<{ page: number; text: string }> = []
  try {
    for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const text = content.items.map((item: { str?: string }) => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim()
      pages.push({ page: pageNumber, text })
    }
  } finally { await document.destroy() }
  return pages
}

function applyPdfMetadata(document: PDFDocument, metadata?: PdfMetadataInput): void {
  if (!metadata) return
  if (metadata.title) document.setTitle(metadata.title)
  if (metadata.author) document.setAuthor(metadata.author)
  if (metadata.subject) document.setSubject(metadata.subject)
  if (metadata.keywords?.length) document.setKeywords(metadata.keywords)
}

function applyPdfTextStamp(args: { page: PDFPage; stamp: PdfTextStampInput; font: Awaited<ReturnType<PDFDocument['embedFont']>> }): void {
  const size = args.stamp.size ?? 14
  args.page.drawText(args.stamp.text, { x: args.stamp.x ?? 48, y: args.stamp.y ?? 48, size, font: args.font, color: parsePdfColor(args.stamp.color), opacity: args.stamp.opacity ?? 0.9 })
}

// ─── LibreOffice helpers ────────────────────────────────────────────────────────

async function resolveLibreOfficeCommand(ctx: OfficeToolContext): Promise<SystemEnvironmentCommandAvailability | null> {
  return findAvailableCommand(ctx, ['soffice', 'libreoffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice'])
}

// ─── LaTeX helpers ──────────────────────────────────────────────────────────────

function getDefaultLatexSourcePath(outputPath: string): string {
  const extension = extname(outputPath)
  return extension ? `${outputPath.slice(0, -extension.length)}.tex` : `${outputPath}.tex`
}

function resolveLatexCompilerCandidates(compiler?: LatexCompiler): string[] {
  switch (compiler ?? 'auto') {
    case 'tectonic': return ['tectonic']
    case 'latexmk': return ['latexmk']
    case 'xelatex': return ['xelatex']
    case 'pdflatex': return ['pdflatex']
    case 'auto': return ['tectonic', 'latexmk', 'xelatex', 'pdflatex']
  }
}

async function resolveLatexCompiler(input: { ctx: OfficeToolContext; compiler?: LatexCompiler }): Promise<SystemEnvironmentCommandAvailability | null> {
  return findAvailableCommand(input.ctx, resolveLatexCompilerCandidates(input.compiler))
}

function buildLatexCompileCommands(input: { compiler: SystemEnvironmentCommandAvailability; sourceFileName: string; tempDir: string; runs?: number }): string[] {
  const executable = commandExecutable(input.compiler)
  const quotedSource = `'${input.sourceFileName}'`
  const quotedTempDir = `'${input.tempDir}'`

  switch (input.compiler.name) {
    case 'tectonic': return [[executable, '--keep-logs', '--keep-intermediates', '--outdir', quotedTempDir, quotedSource].join(' ')]
    case 'latexmk': return [[executable, '-pdf', '-interaction=nonstopmode', '-halt-on-error', `-outdir=${quotedTempDir}`, quotedSource].join(' ')]
    case 'xelatex':
    case 'pdflatex': {
      const runCount = input.runs ?? 2
      const command = [executable, '-interaction=nonstopmode', '-halt-on-error', `-output-directory=${quotedTempDir}`, quotedSource].join(' ')
      return Array.from({ length: runCount }, () => command)
    }
    default: return [[executable, '-interaction=nonstopmode', '-halt-on-error', `-output-directory=${quotedTempDir}`, quotedSource].join(' ')]
  }
}

async function runLatexCompileCommands(input: { ctx: OfficeToolContext; commands: string[]; cwd: string }): Promise<SystemCommandResult[]> {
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
  description: '将 Word 文档（.docx/.doc）转换为 .pdf。使用本机 LibreOffice/soffice headless 转换，保留原文档排版；缺少 LibreOffice 时会返回安装建议。',
  schema: convertWordToPdfSchema,
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: ConvertWordToPdfInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({ cwd: input.cwd, operation: 'Word 转 PDF', targetPath: input.outputPath })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const libreOffice = await resolveLibreOfficeCommand(ctx)
      if (!libreOffice) {
        return buildMissingSystemToolResult({
          ctx, command: 'soffice', reason: '需要使用 LibreOffice headless 将 Word 文档转换为 PDF。', message: '当前 shell 未找到 soffice/libreoffice，暂时无法执行 Word 转 PDF。',
          alternatives: [createBrowserOnlineAlternative({ zhDescription: '不安装本机 LibreOffice，改用 Browser Use 打开在线 Word 转 PDF 服务；上传本地文件前会先确认目标网站和隐私风险。', enDescription: 'Skip local LibreOffice and use Browser Use with an online Word-to-PDF service; confirm the target site and privacy risk before uploading files.', zhDraft: '我暂时不安装 LibreOffice。请改用 Browser Use 的线上流程继续刚才的 Word 转 PDF 任务；如果需要上传本地 Word 文件到第三方网站，请先告诉我目标网站和隐私风险，等我确认后再操作。', enDraft: 'I do not want to install LibreOffice right now. Please use the Browser Use online workflow for the previous Word-to-PDF task. If you need to upload my local Word file to a third-party site, tell me the target site and privacy risk first and wait for confirmation.' })],
        })
      }

      const inputPath = await resolveOfficeInputPathWithExtensions(ctx, input.inputPath, ['.docx', '.doc'])
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const tempDir = await mkdtemp(join(tmpdir(), 'velaros-office-word-pdf-'))
      try {
        const command = [commandExecutable(libreOffice), '--headless', '--convert-to', 'pdf', '--outdir', `'${tempDir}'`, `'${inputPath}'`].join(' ')
        const commandResult = await runOfficeSystemCommand(ctx, command, dirname(inputPath), 180_000)
        if (!commandResult.success) return createCommandFailureResult({ outputPath: output.path, kind: 'pdf', operation: 'Word 转 PDF', commandResult })
        const generatedPdf = await findGeneratedPdf(tempDir, `${basename(inputPath, extname(inputPath))}.pdf`)
        if (!generatedPdf) throw new AppError('EXECUTION', 'Word 转 PDF 命令已结束，但没有生成 PDF 文件。')
        return { ...(await copyOfficeOutput(output, generatedPdf, 'pdf')), converter: libreOffice.name, commandResult }
      } finally { await rm(tempDir, { recursive: true, force: true }).catch(() => undefined) }
    })
  },
}

// ─── Tool: convertPdfToWord ────────────────────────────────────────────────────

export const convertPdfToWord: VelaTool<ConvertPdfToWordInput> = {
  description: '将 PDF 中可提取的文本转换为 .docx Word 文档。适合 PDF→Word、PDF 文本提取后再编辑；扫描件或图片型 PDF 可能只得到少量文本。',
  schema: convertPdfToWordSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: ConvertPdfToWordInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({ cwd: input.cwd, operation: 'PDF 转 Word', targetPath: input.outputPath })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const inputPath = await resolveOfficeInputPath(ctx, input.inputPath, '.pdf')
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.docx', input.overwrite)
      const pages = await extractPdfTextPages(inputPath, input.maxPages)
      const blocks = pages.flatMap((page) => ([
        { kind: 'heading' as const, text: `Page ${page.page}`, level: 2 as const },
        { kind: 'paragraph' as const, text: page.text || '(No extractable text on this page.)', spaceAfter: 180 },
      ]))

      // Reuse word document building from wordTool
      const { Document, Packer } = await import('docx')
      const document = new Document({
        title: input.title ?? `Converted from ${input.inputPath}`,
        creator: input.author ?? 'VelarOS',
        sections: [{ children: buildWordChildren({ title: input.title, blocks } as unknown as Pick<CreateWordDocumentInput, 'title' | 'blocks'>) }],
      })
      const buffer = await Packer.toBuffer(document)
      return writeOfficeBuffer(output, buffer, 'docx')
    })
  },
}

// ─── Tool: createLatexPdf ──────────────────────────────────────────────────────

export const createLatexPdf: VelaTool<CreateLatexPdfInput> = {
  description: '编写 LaTeX 源码并输出 PDF。工具会把 latexSource 写入 .tex，然后使用 tectonic/latexmk/xelatex/pdflatex 编译成 .pdf；适合论文、数学公式、严肃排版和需要 LaTeX 的 PDF 产物。',
  schema: createLatexPdfSchema,
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: CreateLatexPdfInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({ cwd: input.cwd, operation: 'LaTeX 生成 PDF', targetPath: input.outputPath })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const compiler = await resolveLatexCompiler({ ctx, compiler: input.compiler })
      if (!compiler) {
        const requestedCommand = input.compiler && input.compiler !== 'auto' ? input.compiler : 'tectonic'
        return buildMissingSystemToolResult({
          ctx, command: requestedCommand, reason: '需要 LaTeX 编译器将模型编写的 .tex 源码转换为 PDF。', message: '当前 shell 未找到可用的 LaTeX 编译器，暂时无法生成 PDF。',
          alternatives: [createBrowserOnlineAlternative({ zhDescription: '不安装本机 LaTeX 编译器，改用 Browser Use 打开在线 LaTeX 编译服务；粘贴源码或上传文件前会先确认目标网站和隐私风险。', enDescription: 'Skip local LaTeX tooling and use Browser Use with an online LaTeX compiler; confirm the target site and privacy risk before pasting source or uploading files.', zhDraft: '我暂时不安装 LaTeX 编译器。请改用 Browser Use 的线上流程继续刚才的 LaTeX 转 PDF 任务；如果需要把 LaTeX 源码粘贴或上传到第三方网站，请先告诉我目标网站和隐私风险，等我确认后再操作。', enDraft: 'I do not want to install a LaTeX compiler right now. Please use the Browser Use online workflow for the previous LaTeX-to-PDF task. If you need to paste or upload LaTeX source to a third-party site, tell me the target site and privacy risk first and wait for confirmation.' })],
        })
      }

      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const source = await prepareOfficeOutputPath(ctx, input.sourcePath ?? getDefaultLatexSourcePath(input.outputPath), '.tex', input.overwrite)
      await writeFile(source.path, input.latexSource, 'utf8')

      const tempDir = await mkdtemp(join(tmpdir(), 'velaros-office-latex-pdf-'))
      try {
        const commands = buildLatexCompileCommands({ compiler, sourceFileName: basename(source.path), tempDir, runs: input.runs })
        const commandResults = await runLatexCompileCommands({ ctx, commands, cwd: dirname(source.path) })
        const lastResult = commandResults.at(-1)
        if (!lastResult?.success) {
          return { changed: true, pdfCreated: false, kind: 'pdf', sourcePath: source.path, outputPath: output.path, compiler: compiler.name, commandResults, message: 'LaTeX 源码已写入，但 PDF 编译失败；请查看 stdout/stderr 后修正源码或换用编译器。' }
        }
        const generatedPdf = await findGeneratedPdf(tempDir, `${basename(source.path, extname(source.path))}.pdf`)
        if (!generatedPdf) throw new AppError('EXECUTION', 'LaTeX 编译命令已结束，但没有生成 PDF 文件。')
        return { ...(await copyOfficeOutput(output, generatedPdf, 'pdf')), sourcePath: source.path, sourceCreated: source.created, compiler: compiler.name, commandResults }
      } finally { await rm(tempDir, { recursive: true, force: true }).catch(() => undefined) }
    })
  },
}

// ─── Tool: editPdfDocument ─────────────────────────────────────────────────────

export const editPdfDocument: VelaTool<EditPdfDocumentInput> = {
  description: '直接修改现有 PDF：复制/拆分/重排页面、删除页面、旋转页面、添加文字水印或标注、修改元数据，并输出为新的 .pdf。',
  schema: editPdfDocumentSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: EditPdfDocumentInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({ cwd: input.cwd, operation: '编辑 PDF', targetPath: input.outputPath })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const inputPath = await resolveOfficeInputPath(ctx, input.inputPath, '.pdf')
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const sourceDocument = await PDFDocument.load(await readFile(inputPath))
      const outputDocument = await PDFDocument.create()
      const sourcePageNumbers = resolvePdfPageNumbers(sourceDocument.getPageCount(), input.pageSelection, input.removePages)
      const copiedPages = await outputDocument.copyPages(sourceDocument, sourcePageNumbers.map((page) => page - 1))

      copiedPages.forEach((page) => outputDocument.addPage(page))
      applyPdfMetadata(outputDocument, input.metadata)

      const rotateBySourcePage = new Map((input.rotatePages ?? []).map((entry) => [entry.page, entry.degrees] as const))
      const font = await outputDocument.embedFont(StandardFonts.Helvetica)
      const outputPages = outputDocument.getPages()

      outputPages.forEach((page, index) => {
        const sourcePageNumber = sourcePageNumbers[index] ?? index + 1
        const rotation = rotateBySourcePage.get(sourcePageNumber)
        if (rotation) page.setRotation(degrees(rotation))
        for (const stamp of input.textStamps ?? []) {
          if (stamp.allPages || stamp.page === sourcePageNumber || (!stamp.page && !stamp.allPages)) {
            applyPdfTextStamp({ page, stamp, font })
          }
        }
      })

      const buffer = await outputDocument.save()
      return writeOfficeBuffer(output, Buffer.from(buffer), 'pdf')
    })
  },
}
