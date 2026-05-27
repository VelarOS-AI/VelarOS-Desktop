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
  renderParameterDescription as parameterDescription,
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
import { applyPdfMetadata, applyPdfTextStamp, buildLatexCompileCommands, convertPdfToWordSchema, convertWordToPdfSchema, createLatexPdfSchema, editPdfDocumentSchema, ensurePdfjsNodeGlobals, extractPdfTextPages, getDefaultLatexSourcePath, getPdfjsStandardFontDataUrl, inputPdfPathSchema, inputWordPathSchema, latexSourcePathSchema, loadPdfjs, log, makeDOMMatrixStub, parsePdfColor, pdfTextStampSchema, resolveLatexCompiler, resolveLatexCompilerCandidates, resolvePdfPageNumbers, runLatexCompileCommands } from './pdfTools'
import type { ConvertPdfToWordInput, ConvertWordToPdfInput, CreateLatexPdfInput, EditPdfDocumentInput, LatexCompiler, PdfMetadataInput, PdfTextStampInput, PdfjsModule, PdfjsNodeGlobals } from './pdfTools'

// ─── Tool: convertWordToPdf ────────────────────────────────────────────────────

const convertWordToPdf: VelaTool<ConvertWordToPdfInput> = {
  description: toolDescription({
    categoryId: 'office',
    description: '将 Word 文档转换为 PDF。',
    suitable: ['需要把 .docx 或 .doc 文件导出为 .pdf 并尽量保留排版。'],
    forbidden: ['不要用于扫描图片 OCR 或 PDF 编辑。'],
    usage: ['传 inputPath 和 outputPath；覆盖已有文件时传 overwrite=true。'],
    examples: ['转换 Word：convert_word_to_pdf({ inputPath: "report.docx", outputPath: "report.pdf" })。'],
    notes: ['旧版 .doc 会先临时归一化为 .docx；转换依赖本机 LibreOffice。'],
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

const convertPdfToWord: VelaTool<ConvertPdfToWordInput> = {
  description: toolDescription({
    categoryId: 'office',
    description: '将 PDF 可提取文本转换为 Word 文档。',
    suitable: ['需要把 PDF 文本抽取到 .docx 中继续编辑。'],
    forbidden: ['不要期待它对扫描件或图片型 PDF 做 OCR。'],
    usage: ['传 inputPath 和 outputPath；可传 maxPages 限制页数。'],
    examples: ['转换前 20 页：convert_pdf_to_word({ inputPath: "paper.pdf", outputPath: "paper.docx", maxPages: 20 })。'],
    notes: ['输出按页生成 Word 段落。'],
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

const createLatexPdf: VelaTool<CreateLatexPdfInput> = {
  description: toolDescription({
    categoryId: 'office',
    description: '编译 LaTeX 源码并输出 PDF。',
    suitable: ['需要生成论文、数学公式、严肃排版或依赖 LaTeX 的 PDF。'],
    forbidden: ['不要用于普通文本转 PDF；普通文档优先生成 Word 或演示稿。'],
    protocol: ['先写入 .tex 源码；编译失败时读取命令输出后修正源码再重试。'],
    usage: ['传 outputPath 和 latexSource；可指定 compiler、sourcePath 和 runs。'],
    examples: ['生成 PDF：create_latex_pdf({ outputPath: "paper.pdf", latexSource: "\\\\documentclass{article}..." })。'],
    notes: ['会尝试 tectonic、latexmk、xelatex、pdflatex。'],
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

const editPdfDocument: VelaTool<EditPdfDocumentInput> = {
  description: toolDescription({
    categoryId: 'office',
    description: '编辑现有 PDF 并输出新 PDF。',
    suitable: ['需要复制、拆分、重排、删除、旋转页面，添加文字戳或修改元数据。'],
    forbidden: ['不要用它直接覆盖原文件，除非明确传 overwrite=true 且输出路径可覆盖。'],
    usage: ['传 inputPath 和 outputPath；按需传 pageSelection、removePages、rotatePages、textStamps 或 metadata。'],
    examples: ['删除首页：edit_pdf_document({ inputPath: "in.pdf", outputPath: "out.pdf", removePages: [1] })。'],
    notes: ['页码使用 1-based 编号。'],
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
const pdfTools = {
  convert_pdf_to_word: convertPdfToWord,
  convert_word_to_pdf: convertWordToPdf,
  create_latex_pdf: createLatexPdf,
  edit_pdf_document: editPdfDocument,
}

export { pdfTools }
