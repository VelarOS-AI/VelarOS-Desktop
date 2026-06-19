/**
 * @test-meta
 * title: 办公集合
 * summary: 工具 · 集合工具集合：办公集合的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'

import { test } from 'bun:test'
import JSZip from 'jszip'
import { PDFDocument, StandardFonts } from 'pdf-lib'

import { RuntimeReminderScheduler } from '@velaros/agent-runtime'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  SystemCommandResult,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '@velaros/core/types'
import { officeTools } from '@velaros/office-tools'

import type { ToolContext } from '../../../main/tools/ToolTypes'

const stubCodingReminderSessionApis = {
  getReminderScheduler: () => new RuntimeReminderScheduler([]),
  buildReminderInput: () => ({
    toolContext: null as any,
    snapshot: {
      modifiedPaths: [],
      hasWorkspaceEdits: false,
      hasWorkspaceInspection: false,
      needsChangeInspection: false,
      needsVerificationCommand: false,
      reminderIssuedForCurrentEdits: false,
      verificationReminderIssuedForCurrentEdits: false,
      latestVerificationStatus: null,
      activeVerificationFailure: null,
    },
    editVersion: 0,
    capabilityToolNames: () => [] as string[],
  }),
  finalizeReminderConsumeResult: () => undefined,
  recordToolCallResult: () => undefined,
  recordToolCallFailure: () => undefined,
  getRedundantToolCallMessage: () => null,
  getRecentFileChanges: () => [],
  recordVerificationReminderIssued: () => undefined,
  enableToolNames: (toolNames: string[]) => toolNames,
  hasActiveToolCategoryAccess: () => true,
  isToolCategoryAllowed: () => true,
  isMemoryAutonomyEnabled: () => false,
  getActiveToolCategories: () => ['office'] as ToolCategoryId[],
  getToolSurfaceProfile: () => 'guided' as ToolSurfaceProfileId,
  setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => profile,
  getRunProfile: () => 'auto' as RunProfileSelectionId,
  getBudgetOverrideToolCategories: () => [] as ToolCategoryId[],
  getBudgetOverrideToolNames: () => [] as string[],
  setRunProfile: (profile: RunProfileSelectionId) => profile,
  grantSessionToolCategoryApproval: (category: ToolCategoryId) => [category],
  hasSessionToolCategoryApproval: () => false,
  getSessionApprovedToolCategories: () => [] as ToolCategoryId[],
  consumePendingAutoApprovalNotice: () => null,
  enablePromptFeatures: (features: ChatPromptFeatureId[]) => features,
  disablePromptFeatures: () => [] as ChatPromptFeatureId[],
  hasPromptFeatureAccess: () => true,
  getEnabledPromptFeatures: () => [] as ChatPromptFeatureId[],
  getWorkspaceRevisionHints: () => ({}),
  getWorkspaceExternallyTouchedPaths: () => [],
  notifyExternalFilesystemTouches: () => undefined,
} as const

type MockRunCommand = (
  command: string,
  options?: { cwd?: string }
) => Promise<Partial<SystemCommandResult> | void>

interface ToolContextOptions {
  availableCommands?: Record<string, string>
  onRunCommand?: MockRunCommand
}

function createMockCommandResult(
  command: string,
  cwd: string,
  overrides: Partial<SystemCommandResult> = {}
): SystemCommandResult {
  return {
    command,
    cwd,
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    durationMs: 1,
    timedOut: false,
    aborted: false,
    truncated: false,
    success: true,
    verification: {
      kind: 'unknown',
      status: 'passed',
      issues: [],
    },
    ...overrides,
  }
}

function createToolContext(rootPath: string, options: ToolContextOptions = {}): ToolContext {
  let activeRootPath = rootPath

  return {
    abortSignal: new AbortController().signal,
    log: {} as any,
    windowId: 1,
    sessionId: 'office-test',
    locale: 'zh-CN',
    grantedPermissions: new Set(['fs:read', 'fs:write', 'process:exec']),
    planningMode: false,
    selectedSkillIds: [],
    skills: {
      listRoleSkills: () => [],
      readRoleSkill: () => null,
    },
    browserControlMode: 'code-first',
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => true,
    codingSession: {
      recordToolResult: () => undefined,
      ...stubCodingReminderSessionApis,
      recordVerificationPlanResult: () => undefined,
      recordVerificationFailure: () => undefined,
      getSnapshot: () => ({}) as any,
      enableToolCategories: (categories) => categories,
      disableToolCategories: (categories) => categories,
      hasToolCategoryAccess: () => true,
      getEnabledToolCategories: () => ['office'],
    },
    memory: {} as any,
    knowledge: {} as any,
    workspace: {
      getRootPath: () => activeRootPath,
      prepareMutationWorkspace: async () => ({
        approved: true,
        rootPath: activeRootPath,
        switched: false,
        alreadyAuthorized: true,
        rejectionMessage: null,
        message: 'test authorization',
      }),
      runInDirectory: async (path: string, action: () => Promise<unknown>) => {
        const previousRootPath = activeRootPath
        activeRootPath = resolve(activeRootPath, path)
        try {
          return await action()
        } finally {
          activeRootPath = previousRootPath
        }
      },
    } as any,
    browser: {} as any,
    system: {
      inspectEnvironment: async (commands?: string[]) => ({
        os: {
          platform: process.platform,
          arch: process.arch,
          release: 'test',
          homeDir: rootPath,
        },
        shell: {
          path: '/bin/zsh',
          variableCount: 0,
          pathEntries: [],
        },
        workspace: {
          systemWorkspaceRoot: rootPath,
          activeRoot: activeRootPath,
          configuredRoots: [],
          activeConfiguredRoot: null,
        },
        commands: (commands ?? []).map((command) => ({
          name: command,
          available: !!options.availableCommands?.[command],
          path: options.availableCommands?.[command] ?? null,
        })),
      }),
      createSystemToolInstallSuggestion: ({
        command,
        reason,
      }: {
        command: string
        reason: string
      }) => ({
        id: `system-tool:${command}`,
        toolId: command,
        label: command,
        command,
        packageName: command,
        reason,
        installCommand: `brew install ${command}`,
        installAvailable: true,
        detectedAt: Date.now(),
        triggeredBy: {
          scope: 'workspace' as const,
          command,
        },
      }),
      runCommand: async (command: string, commandOptions?: { cwd?: string }) => {
        const override = await options.onRunCommand?.(command, commandOptions)
        return createMockCommandResult(
          command,
          commandOptions?.cwd ?? activeRootPath,
          override ?? {}
        )
      },
    } as any,
    computer: {} as any,
    governance: {} as any,
    activeContext: {} as any,
    conversation: {} as any,
    role: {
      id: 'operator',
      label: 'operator',
      description: 'operator',
      nextAllowedRoles: [],
    },
    execution: null,
    listTools: () => [],
    listToolCategories: () => [],
    getEnabledToolCategories: () => ['office'],
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
    query: async () => '',
  }
}

async function assertOfficeZip(path: string): Promise<void> {
  const data = await readFile(path)
  assert.equal(data.subarray(0, 2).toString('utf8'), 'PK')
  assert.ok(data.byteLength > 1000)
}

async function readDocxDocumentXml(path: string): Promise<string> {
  const zip = await JSZip.loadAsync(await readFile(path))
  const documentFile = zip.file('word/document.xml')
  assert.ok(documentFile, 'expected word/document.xml in docx')
  return documentFile.async('string')
}

async function assertPdf(path: string): Promise<void> {
  const data = await readFile(path)
  assert.equal(data.subarray(0, 4).toString('utf8'), '%PDF')
  assert.ok(data.byteLength > 500)
}

async function writeSamplePdf(path: string): Promise<void> {
  const document = await PDFDocument.create()
  const font = await document.embedFont(StandardFonts.Helvetica)
  const firstPage = document.addPage([420, 594])
  firstPage.drawText('Quarterly revenue report', {
    x: 48,
    y: 520,
    size: 16,
    font,
  })
  firstPage.drawText('Revenue grew 18 percent year over year.', {
    x: 48,
    y: 488,
    size: 12,
    font,
  })
  const secondPage = document.addPage([420, 594])
  secondPage.drawText('Appendix page', {
    x: 48,
    y: 520,
    size: 14,
    font,
  })

  await writeFile(path, await document.save())
}

function extractQuotedArgs(command: string): string[] {
  return [...command.matchAll(/'([^']+)'/g)].map((match) => match[1] ?? '')
}

function extractMockOutDir(command: string): string {
  const args = extractQuotedArgs(command)
  const tempArg = args.find((arg) => basename(arg).startsWith('velaros-office'))
  assert.ok(tempArg, `expected temp output dir in command: ${command}`)
  return tempArg
}

async function withMarkItDownResourceRoot<T>(
  resourceRoot: string,
  action: () => Promise<T>
): Promise<T> {
  const previous = process.env.VELAROS_MARKITDOWN_RESOURCE_ROOT
  process.env.VELAROS_MARKITDOWN_RESOURCE_ROOT = resourceRoot
  try {
    return await action()
  } finally {
    if (previous === undefined) {
      delete process.env.VELAROS_MARKITDOWN_RESOURCE_ROOT
    } else {
      process.env.VELAROS_MARKITDOWN_RESOURCE_ROOT = previous
    }
  }
}

async function writeMarkItDownResourcePackage(resourceRoot: string): Promise<string> {
  const packageRoot = join(
    resourceRoot,
    'markitdown',
    `markitdown-${process.platform}-${process.arch}`
  )
  const binDir = join(packageRoot, 'bin')
  await mkdir(binDir, { recursive: true })
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ version: '9.9.9' }))
  const launcher = join(binDir, process.platform === 'win32' ? 'markitdown.cmd' : 'markitdown')
  await writeFile(launcher, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n')
  if (process.platform !== 'win32') {
    await chmod(launcher, 0o755)
  }
  return packageRoot
}

// ─────────────────────────────────────────────
// Word
// ─────────────────────────────────────────────

test('Office creation tools expose compact preset and guided surfaces', () => {
  assert.ok(officeTools.convert_document_to_markdown)

  const wordPreset = officeTools.create_word_document.surfaces?.preset?.schema.safeParse({
    outputPath: 'out/brief.docx',
    title: 'Brief',
    content: '# Brief\n\nHello.',
  })
  assert.equal(wordPreset?.success, true)
  if (!wordPreset?.success) throw new Error('expected word preset to parse')
  assert.deepEqual(
    officeTools.create_word_document.surfaces?.preset?.normalize?.(wordPreset.data, null as any),
    {
      outputPath: 'out/brief.docx',
      title: 'Brief',
      content: '# Brief\n\nHello.',
      overwrite: undefined,
    }
  )

  const presentationGuided = officeTools.create_presentation.surfaces?.guided?.schema.safeParse({
    outputPath: 'out/deck.pptx',
    title: 'Roadmap',
    template: 'consulting',
    content: '# Roadmap\n- Now\n---\n# Next\n- Later',
  })
  assert.equal(presentationGuided?.success, true)
  if (!presentationGuided?.success) throw new Error('expected presentation guided to parse')
  assert.deepEqual(
    officeTools.create_presentation.surfaces?.guided?.normalize?.(
      presentationGuided.data,
      null as any
    ),
    {
      outputPath: 'out/deck.pptx',
      title: 'Roadmap',
      template: 'consulting',
      content: '# Roadmap\n- Now\n---\n# Next\n- Later',
    }
  )

  const spreadsheetPreset = officeTools.create_spreadsheet.surfaces?.preset?.schema.safeParse({
    outputPath: 'out/data.xlsx',
    title: 'Data',
    content: 'name,value\nA,1',
  })
  assert.equal(spreadsheetPreset?.success, true)
  if (!spreadsheetPreset?.success) throw new Error('expected spreadsheet preset to parse')
  assert.deepEqual(
    officeTools.create_spreadsheet.surfaces?.preset?.normalize?.(
      spreadsheetPreset.data,
      null as any
    ),
    {
      outputPath: 'out/data.xlsx',
      title: 'Data',
      content: 'name,value\nA,1',
      overwrite: undefined,
    }
  )
})

test('Office markdown: reports missing bundled MarkItDown runtime without install suggestion', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-markitdown-missing-'))
  const resourceRoot = await mkdtemp(join(tmpdir(), 'velaros-office-markitdown-resource-missing-'))
  const ctx = createToolContext(rootPath)
  try {
    const sourcePath = join(rootPath, 'source.pdf')
    await writeSamplePdf(sourcePath)

    const result = (await withMarkItDownResourceRoot(resourceRoot, async () =>
      officeTools.convert_document_to_markdown.execute(
        {
          inputPath: 'source.pdf',
        },
        ctx
      )
    )) as {
      changed: boolean
      skipped: boolean
      missingRuntime: string
      message: string
      systemToolSuggestion: null
    }

    assert.equal(result.changed, false)
    assert.equal(result.skipped, true)
    assert.equal(result.missingRuntime, 'markitdown')
    assert.match(result.message, /内置 MarkItDown runtime/)
    assert.equal(result.systemToolSuggestion, null)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
    await rm(resourceRoot, { recursive: true, force: true })
  }
})

test('Office markdown: converts workspace document with bundled MarkItDown resource', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-markitdown-convert-'))
  const resourceRoot = await mkdtemp(join(tmpdir(), 'velaros-office-markitdown-resource-'))
  const packageRoot = await writeMarkItDownResourcePackage(resourceRoot)
  const commands: string[] = []
  const ctx = createToolContext(rootPath, {
    onRunCommand: async (command) => {
      commands.push(command)
      assert.match(command, /markitdown/)
      assert.match(command, new RegExp(packageRoot.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.match(command, /source\.pdf/)
      const outputPath = extractQuotedArgs(command).find((arg) => arg.endsWith('.md'))
      const markdown = '# Source PDF\n\nConverted by MarkItDown.\n'
      if (outputPath) {
        await writeFile(outputPath, markdown)
        return
      }
      return { stdout: markdown }
    },
  })
  try {
    const sourcePath = join(rootPath, 'source.pdf')
    await writeSamplePdf(sourcePath)

    const result = (await withMarkItDownResourceRoot(resourceRoot, async () =>
      officeTools.convert_document_to_markdown.execute(
        {
          inputPath: 'source.pdf',
          outputPath: 'out/source.md',
        },
        ctx
      )
    )) as {
      changed: boolean
      inputPath: string
      kind: string
      markdown: string
      output: { path: string; kind: string; created: boolean; bytes: number }
    }

    assert.equal(result.changed, true)
    assert.equal(result.kind, 'markdown')
    assert.equal(result.inputPath, sourcePath)
    assert.match(result.markdown, /# Source PDF/)
    assert.equal(result.output.kind, 'markdown')
    assert.equal(result.output.created, true)
    assert.ok(result.output.bytes > 0)
    assert.equal(
      await readFile(result.output.path, 'utf8'),
      '# Source PDF\n\nConverted by MarkItDown.\n'
    )
    assert.equal(commands.length, 1)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
    await rm(resourceRoot, { recursive: true, force: true })
  }
})

test('Word: generates docx with rich runs, table cell styles, and page break', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-word-'))
  const ctx = createToolContext(rootPath)
  try {
    const result = (await officeTools.create_word_document.execute(
      {
        outputPath: 'out/rich.docx',
        title: 'Rich Word Test',
        blocks: [
          { kind: 'heading', text: 'Introduction', level: 1, color: 'CC0000', align: 'center' },
          {
            kind: 'paragraph',
            runs: [
              { text: 'Hello ', bold: true, color: '2563EB', fontSize: 28 },
              { text: 'world', italic: true, underline: true },
              { text: ' — link', link: 'https://example.com', color: '0000FF' },
            ],
          },
          {
            kind: 'paragraph',
            text: 'Line one\nLine two\nLine three',
            align: 'justify',
            spaceAfter: 240,
          },
          {
            kind: 'bullets',
            items: [
              'Plain bullet',
              {
                text: 'Styled bullet',
                runs: [{ text: 'Styled', bold: true, color: 'FF6600' }],
                level: 0,
              },
              { text: 'Indented', level: 1 },
            ],
          },
          {
            kind: 'table',
            header: true,
            headerBgColor: '1E40AF',
            borderColor: 'CCCCCC',
            widthPct: 100,
            rows: [
              [
                { text: 'Name', bold: true, color: 'FFFFFF', align: 'center' },
                { text: 'Value', bold: true, color: 'FFFFFF', align: 'center' },
                { text: 'Status', bold: true, color: 'FFFFFF', align: 'center' },
              ],
              [
                { text: 'Alpha', bgColor: 'EFF6FF' },
                { text: '42', align: 'right' },
                { text: '✓ OK', color: '16A34A' },
              ],
              [
                { text: 'Beta', columnSpan: 2 },
                { text: '✗ Fail', color: 'DC2626' },
              ],
            ],
          },
          { kind: 'pageBreak' },
          { kind: 'heading', text: 'Appendix', level: 2 },
          { kind: 'paragraph', text: 'After page break.' },
        ],
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'docx')
    assert.equal(result.created, true)
    await assertOfficeZip(result.path)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('Word: accepts long markdown/plain text content instead of structured blocks', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-word-text-'))
  const ctx = createToolContext(rootPath)
  const longParagraph = '矩阵特征值与特征向量在理论分析和工程应用中具有基础地位。'.repeat(80)
  const content = [
    '# 摘要',
    longParagraph,
    '',
    '## 关键词',
    '- 矩阵',
    '- 特征值',
    '- 特征向量',
    '',
    '| 符号 | 含义 |',
    '| --- | --- |',
    '| λ | 特征值 |',
    '| x | 特征向量 |',
  ].join('\n')

  try {
    assert.equal(
      officeTools.create_word_document.schema.safeParse({
        outputPath: 'out/from-text.docx',
        blocks: content,
      }).success,
      true
    )

    const result = (await officeTools.create_word_document.execute(
      {
        outputPath: 'out/from-text.docx',
        title: '矩阵特征值与特征向量的理论及其应用',
        blocks: content,
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'docx')
    assert.equal(result.created, true)
    const documentXml = await readDocxDocumentXml(result.path)
    assert.match(documentXml, /摘要/)
    assert.match(documentXml, /特征向量/)
    assert.match(documentXml, /<w:tbl>/)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('Word: academic profile adds cover, TOC field, abstract, keywords, and page footer', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-word-academic-'))
  const ctx = createToolContext(rootPath)
  try {
    const result = (await officeTools.create_word_document.execute(
      {
        outputPath: 'out/academic.docx',
        title: '生成式智能体办公文档自动化研究',
        author: '陈诺',
        profile: 'thesis',
        metadata: {
          school: 'VelarOS University',
          department: '计算机学院',
          major: '软件工程',
          advisor: '李老师',
          date: '2026-05-14',
        },
        abstract: '本文研究生成式智能体在办公文档自动化中的结构化规划与排版生成能力。',
        keywords: ['生成式智能体', 'Office 自动化', '论文排版'],
        blocks: [
          { kind: 'heading', text: '第一章 绪论', level: 1 },
          { kind: 'paragraph', text: '研究背景、问题定义与研究价值。' },
          { kind: 'heading', text: '1.1 研究背景', level: 2 },
          { kind: 'paragraph', text: '围绕真实办公任务构建结构化生成流程。' },
        ],
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'docx')
    assert.equal(result.created, true)
    const zip = await JSZip.loadAsync(await readFile(result.path))
    const documentXml = await readDocxDocumentXml(result.path)
    const settingsXml = await zip.file('word/settings.xml')?.async('string')
    const footerXml = await zip.file('word/footer1.xml')?.async('string')
    assert.match(documentXml, /目录/)
    assert.match(documentXml, /TOC/)
    assert.match(documentXml, /摘要/)
    assert.match(documentXml, /关键词/)
    assert.match(documentXml, /第一章 绪论/)
    assert.match(settingsXml ?? '', /updateFields/)
    assert.match(footerXml ?? '', /PAGE/)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('Word: appendMode appends to an existing docx even when overwrite is also true', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-word-append-'))
  const ctx = createToolContext(rootPath)
  try {
    const initial = (await officeTools.create_word_document.execute(
      {
        outputPath: 'out/thesis.docx',
        title: '矩阵特征值与特征向量的理论及其应用',
        blocks: '# 第一章 绪论\n初始正文。',
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    const initialStats = await stat(initial.path)
    const appended = (await officeTools.create_word_document.execute(
      {
        outputPath: 'out/thesis.docx',
        appendMode: true,
        overwrite: true,
        blocks: '## 第二章 理论基础\n追加正文，不应覆盖第一章。',
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    await officeTools.create_word_document.execute(
      {
        outputPath: 'out/thesis.docx',
        appendMode: true,
        blocks: [
          {
            kind: 'paragraph',
            runs: [{ text: '参考资料', link: 'https://example.com/matrix' }],
          },
        ],
      },
      ctx
    )

    const appendedStats = await stat(appended.path)
    const zip = await JSZip.loadAsync(await readFile(appended.path))
    const documentXml = await readDocxDocumentXml(appended.path)
    const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string')
    assert.equal(appended.created, false)
    assert.ok(appendedStats.size >= initialStats.size)
    assert.match(documentXml, /第一章 绪论/)
    assert.match(documentXml, /第二章 理论基础/)
    assert.match(documentXml, /w:hyperlink/)
    assert.match(relsXml ?? '', /https:\/\/example\.com\/matrix/)
    assert.ok(documentXml.indexOf('第一章 绪论') < documentXml.indexOf('第二章 理论基础'))
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

// ─────────────────────────────────────────────
// PPT
// ─────────────────────────────────────────────

test('PPT: generates pptx with free-form elements (text, table, shape, chart)', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-pptx-'))
  const ctx = createToolContext(rootPath)
  try {
    const result = (await officeTools.create_presentation.execute(
      {
        outputPath: 'out/deck.pptx',
        title: 'Free Layout Deck',
        layout: 'LAYOUT_WIDE',
        theme: { headFontFace: 'Aptos Display', bodyFontFace: 'Aptos' },
        slides: [
          {
            background: { color: 'F8FAFC' },
            elements: [
              {
                kind: 'text',
                value: 'Free Layout Deck',
                x: 0.5,
                y: 0.3,
                w: 12,
                h: 0.8,
                options: {
                  fontSize: 36,
                  bold: true,
                  color: '1E3A8A',
                  fontFace: 'Aptos Display',
                  align: 'center',
                },
              },
              {
                kind: 'text',
                value: 'Generated by VelarOS · Full style control',
                x: 0.5,
                y: 1.2,
                w: 12,
                h: 0.4,
                options: { fontSize: 14, color: '6B7280', align: 'center' },
              },
              {
                kind: 'shape',
                shape: 'rect',
                x: 0.5,
                y: 6.8,
                w: 12,
                h: 0.04,
                options: { fill: { color: '2563EB' }, line: { color: '2563EB' } },
              },
            ],
            notes: 'Title slide',
          },
          {
            background: { color: 'FFFFFF' },
            elements: [
              {
                kind: 'text',
                value: 'Rich Text Runs',
                x: 0.5,
                y: 0.3,
                w: 12,
                h: 0.6,
                options: { fontSize: 24, bold: true, color: '111827' },
              },
              {
                kind: 'text',
                value: [
                  { text: 'Bold red  ', options: { bold: true, color: 'DC2626' } },
                  { text: 'italic blue  ', options: { italic: true, color: '2563EB' } },
                  { text: 'normal', options: { color: '374151' } },
                ],
                x: 0.5,
                y: 1.2,
                w: 12,
                h: 0.5,
                options: { fontSize: 18 },
              },
              {
                kind: 'table',
                rows: [
                  [
                    {
                      text: 'Feature',
                      options: { bold: true, fill: { color: '1E40AF' }, color: 'FFFFFF' },
                    },
                    {
                      text: 'Support',
                      options: { bold: true, fill: { color: '1E40AF' }, color: 'FFFFFF' },
                    },
                  ],
                  [
                    { text: 'Custom x/y/w/h', options: { color: '111827' } },
                    { text: '✅', options: { align: 'center' } },
                  ],
                  [
                    { text: 'Full style options', options: { color: '111827' } },
                    { text: '✅', options: { align: 'center' } },
                  ],
                  [
                    { text: 'Image support', options: { color: '111827' } },
                    { text: '✅', options: { align: 'center' } },
                  ],
                ],
                x: 0.5,
                y: 2.0,
                w: 12,
                h: 3.0,
                options: { fontSize: 14, border: { color: 'D1D5DB', pt: 1 } },
              },
              {
                kind: 'chart',
                chartType: 'bar',
                data: [
                  {
                    name: '采用率',
                    labels: ['Q1', 'Q2', 'Q3'],
                    values: [32, 48, 67],
                  },
                ],
                x: 0.5,
                y: 5.25,
                w: 12,
                h: 1.55,
                options: {
                  showLegend: false,
                  showValue: true,
                  valAxisHidden: true,
                  catAxisLabelColor: '374151',
                },
              },
            ],
          },
        ],
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'pptx')
    assert.equal(result.created, true)
    await assertOfficeZip(result.path)
    const zip = await JSZip.loadAsync(await readFile(result.path))
    assert.ok(zip.file('ppt/charts/chart1.xml'))
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('PPT: accepts markdown/plain text slides instead of structured slide arrays', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-pptx-text-'))
  const ctx = createToolContext(rootPath)
  const content = [
    '# 矩阵特征值与特征向量',
    '- 研究背景',
    '- 理论基础',
    '- 工程应用',
    '---',
    '# 应用场景',
    '主成分分析、稳定性分析和谱聚类都依赖特征值分解。',
  ].join('\n')

  try {
    assert.equal(
      officeTools.create_presentation.schema.safeParse({
        outputPath: 'out/from-text.pptx',
        slides: content,
      }).success,
      true
    )

    const result = (await officeTools.create_presentation.execute(
      {
        outputPath: 'out/from-text.pptx',
        title: '矩阵专题',
        template: 'consulting',
        slides: content,
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'pptx')
    assert.equal(result.created, true)
    await assertOfficeZip(result.path)
    const zip = await JSZip.loadAsync(await readFile(result.path))
    const firstSlideXml = await zip.file('ppt/slides/slide1.xml')?.async('string')
    assert.match(firstSlideXml ?? '', /矩阵专题|矩阵特征值/)
    assert.match(firstSlideXml ?? '', /EAB308|eab308|172554/)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

// ─────────────────────────────────────────────
// Excel
// ─────────────────────────────────────────────

test('Excel: generates xlsx with cell styles, formulas, rich text, merges, multi-sheet', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-xlsx-'))
  const ctx = createToolContext(rootPath)
  try {
    const result = (await officeTools.create_spreadsheet.execute(
      {
        outputPath: 'out/workbook.xlsx',
        title: 'Style Test',
        sheets: [
          {
            name: '销售数据',
            freezeRows: 1,
            tabColor: 'FF2563EB',
            columns: [
              { header: '月份', width: 10 },
              { header: '收入', width: 14, style: { numFmt: '"¥"#,##0.00' } },
              { header: '支出', width: 14 },
              { header: '净利润', width: 14 },
            ],
            rows: [
              [
                {
                  value: '1月',
                  font: { bold: true, color: 'FFFFFF' },
                  fill: { type: 'pattern', pattern: 'solid', fgColor: '2563EB' },
                  alignment: { horizontal: 'center' },
                },
                { value: 120000, numFmt: '"¥"#,##0.00', font: { bold: true } },
                { value: 85000, numFmt: '"¥"#,##0.00' },
                { formula: 'C2-D2', numFmt: '"¥"#,##0.00', font: { color: '16A34A', bold: true } },
              ],
              [
                { value: '2月', alignment: { horizontal: 'center' } },
                { value: 135000, numFmt: '"¥"#,##0.00' },
                { value: 90000, numFmt: '"¥"#,##0.00' },
                { formula: 'C3-D3', numFmt: '"¥"#,##0.00', font: { color: '16A34A' } },
              ],
              [
                {
                  value: '合计',
                  font: { bold: true },
                  fill: { type: 'pattern', pattern: 'solid', fgColor: 'F3F4F6' },
                  border: { top: { style: 'medium' }, bottom: { style: 'medium' } },
                },
                { formula: 'SUM(C2:C3)', numFmt: '"¥"#,##0.00', font: { bold: true } },
                { formula: 'SUM(D2:D3)', numFmt: '"¥"#,##0.00', font: { bold: true } },
                {
                  formula: 'SUM(E2:E3)',
                  numFmt: '"¥"#,##0.00',
                  font: { bold: true, color: '16A34A' },
                },
              ],
            ],
          },
          {
            name: '富文本与合并',
            rows: [
              [
                {
                  value: '合并标题',
                  colSpan: 3,
                  font: { bold: true, size: 16, color: 'FFFFFF' },
                  fill: { type: 'pattern', pattern: 'solid', fgColor: '1E40AF' },
                  alignment: { horizontal: 'center', vertical: 'middle' },
                  rowHeight: 32,
                },
                null,
                null,
              ],
              [
                {
                  richText: [
                    { text: 'Bold red ', font: { bold: true, color: 'DC2626' } },
                    { text: '+ normal', font: { bold: false } },
                  ],
                },
                {
                  value: 'Click me',
                  link: 'https://example.com',
                  tooltip: 'Open example',
                  font: { color: '2563EB', underline: true },
                },
                { value: true, alignment: { horizontal: 'center' } },
              ],
              [{ dateValue: '2026-05-01T00:00:00Z', numFmt: 'yyyy-mm-dd' }, null, null],
            ],
          },
        ],
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'xlsx')
    assert.equal(result.created, true)
    await assertOfficeZip(result.path)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('Excel: accepts CSV/Markdown text sheets instead of structured sheet arrays', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-xlsx-text-'))
  const ctx = createToolContext(rootPath)
  const csv = ['月份,收入,支出', '1月,120000,85000', '2月,135000,90000'].join('\n')

  try {
    assert.equal(
      officeTools.create_spreadsheet.schema.safeParse({
        outputPath: 'out/from-csv.xlsx',
        sheets: csv,
      }).success,
      true
    )

    const result = (await officeTools.create_spreadsheet.execute(
      {
        outputPath: 'out/from-csv.xlsx',
        title: '销售数据',
        sheets: csv,
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'xlsx')
    assert.equal(result.created, true)
    await assertOfficeZip(result.path)
    const zip = await JSZip.loadAsync(await readFile(result.path))
    const sharedStrings = await zip.file('xl/sharedStrings.xml')?.async('string')
    assert.match(sharedStrings ?? '', /月份/)
    assert.match(sharedStrings ?? '', /收入/)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

// ─────────────────────────────────────────────
// PDF
// ─────────────────────────────────────────────

test('PDF: converts extractable text to docx', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-pdf-word-'))
  const ctx = createToolContext(rootPath)
  try {
    const sourcePath = join(rootPath, 'source.pdf')
    await writeSamplePdf(sourcePath)

    const result = (await officeTools.convert_pdf_to_word.execute(
      {
        inputPath: 'source.pdf',
        outputPath: 'out/from-pdf.docx',
        title: 'Converted PDF',
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'docx')
    assert.equal(result.created, true)
    await assertOfficeZip(result.path)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('PDF: converts Word documents to PDF via LibreOffice command output', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-word-pdf-'))
  const ctx = createToolContext(rootPath, {
    availableCommands: {
      soffice: '/usr/bin/soffice',
    },
    onRunCommand: async (command) => {
      const outDir = extractMockOutDir(command)
      const inputPath = extractQuotedArgs(command).at(-1)
      assert.ok(inputPath)
      await writeSamplePdf(join(outDir, `${basename(inputPath, extname(inputPath))}.pdf`))
    },
  })
  try {
    const sourcePath = join(rootPath, 'source.docx')
    await writeFile(sourcePath, Buffer.from('dummy docx'))

    const result = (await officeTools.convert_word_to_pdf.execute(
      {
        inputPath: 'source.docx',
        outputPath: 'out/from-word.pdf',
      },
      ctx
    )) as { path: string; kind: string; created: boolean; converter: string }

    assert.equal(result.kind, 'pdf')
    assert.equal(result.created, true)
    assert.equal(result.converter, 'soffice')
    await assertPdf(result.path)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('PDF: normalizes legacy DOC to DOCX before converting Word to PDF', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-doc-word-pdf-'))
  const commands: string[] = []
  const ctx = createToolContext(rootPath, {
    availableCommands: {
      soffice: '/usr/bin/soffice',
    },
    onRunCommand: async (command) => {
      commands.push(command)
      const outDir = extractMockOutDir(command)
      const inputPath = extractQuotedArgs(command).at(-1)
      assert.ok(inputPath)
      if (command.includes('--convert-to docx')) {
        await writeFile(
          join(outDir, `${basename(inputPath, extname(inputPath))}.docx`),
          Buffer.from('normalized docx')
        )
        return
      }
      await writeSamplePdf(join(outDir, `${basename(inputPath, extname(inputPath))}.pdf`))
    },
  })
  try {
    const sourcePath = join(rootPath, 'legacy.doc')
    await writeFile(sourcePath, Buffer.from('legacy doc'))

    const result = (await officeTools.convert_word_to_pdf.execute(
      {
        inputPath: 'legacy.doc',
        outputPath: 'out/from-legacy.pdf',
      },
      ctx
    )) as {
      path: string
      kind: string
      normalizedInput: { sourceExtension: string; convertedFromLegacyDoc: boolean }
      legacyConversionCommandResult: Nullable<SystemCommandResult>
    }

    assert.equal(result.kind, 'pdf')
    assert.equal(result.normalizedInput.sourceExtension, '.doc')
    assert.equal(result.normalizedInput.convertedFromLegacyDoc, true)
    assert.equal(result.legacyConversionCommandResult?.success, true)
    assert.equal(commands.length, 2)
    assert.match(commands[0] ?? '', /--convert-to docx/)
    assert.match(commands[1] ?? '', /--convert-to pdf/)
    await assertPdf(result.path)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('Office preview: parses a generated Word document into HTML preview', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-preview-docx-'))
  const ctx = createToolContext(rootPath)
  try {
    await officeTools.create_word_document.execute(
      {
        outputPath: 'out/source.docx',
        title: 'Office Preview Source',
        blocks: [
          { kind: 'heading', text: '预览章节', level: 1 },
          { kind: 'paragraph', text: '用于验证 Office 文档结构解析和浏览器 HTML 预览。' },
          {
            kind: 'table',
            rows: [
              [{ text: '指标' }, { text: '结果' }],
              [{ text: '结构解析' }, { text: '通过' }],
            ],
          },
        ],
      },
      ctx
    )

    const result = (await officeTools.preview_office_document.execute(
      {
        inputPath: 'out/source.docx',
        outputPath: 'out/source-preview.html',
      },
      ctx
    )) as {
      changed: boolean
      kind: string
      preview: { outline?: Array<{ title: string }>; summary: { tables?: number } }
      htmlPreview: { path: string; kind: string; created: boolean }
    }

    assert.equal(result.changed, true)
    assert.equal(result.kind, 'docx')
    assert.equal(result.htmlPreview.kind, 'html')
    assert.equal(result.htmlPreview.created, true)
    assert.ok(result.preview.outline?.some((item) => item.title === '预览章节'))
    assert.equal(result.preview.summary.tables, 1)
    const html = await readFile(result.htmlPreview.path, 'utf8')
    assert.match(html, /Office Preview Source/)
    assert.match(html, /预览章节/)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('PDF: writes LaTeX source and compiles it to PDF', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-latex-pdf-'))
  const ctx = createToolContext(rootPath, {
    availableCommands: {
      tectonic: '/usr/bin/tectonic',
    },
    onRunCommand: async (command) => {
      const outDir = extractMockOutDir(command)
      const sourceFileName = extractQuotedArgs(command).at(-1)
      assert.ok(sourceFileName)
      await writeSamplePdf(join(outDir, `${basename(sourceFileName, extname(sourceFileName))}.pdf`))
    },
  })
  try {
    const latexSource = [
      '\\documentclass{article}',
      '\\begin{document}',
      'Hello from LaTeX.',
      '\\end{document}',
    ].join('\n')

    const result = (await officeTools.create_latex_pdf.execute(
      {
        outputPath: 'out/paper.pdf',
        sourcePath: 'src/paper.tex',
        latexSource,
      },
      ctx
    )) as { path: string; sourcePath: string; kind: string; compiler: string }

    assert.equal(result.kind, 'pdf')
    assert.equal(result.compiler, 'tectonic')
    assert.equal((await readFile(result.sourcePath, 'utf8')).includes('Hello from LaTeX.'), true)
    await assertPdf(result.path)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('PDF: returns install suggestion when LaTeX compiler is missing', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-latex-missing-'))
  const ctx = createToolContext(rootPath)
  try {
    const result = (await officeTools.create_latex_pdf.execute(
      {
        outputPath: 'out/missing.pdf',
        latexSource: '\\documentclass{article}\\begin{document}Missing\\end{document}',
      },
      ctx
    )) as {
      changed: boolean
      systemToolSuggestion: Nullable<{
        command: string
        alternatives?: Array<{ id: string; draft: { 'zh-CN': string } }>
      }>
    }

    assert.equal(result.changed, false)
    assert.equal(result.systemToolSuggestion?.command, 'tectonic')
    assert.equal(result.systemToolSuggestion?.alternatives?.[0]?.id, 'browser-online')
    assert.match(
      result.systemToolSuggestion?.alternatives?.[0]?.draft['zh-CN'] ?? '',
      /Browser Use/
    )
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('PDF: edits pages, metadata, rotation, and text stamps', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-pdf-edit-'))
  const ctx = createToolContext(rootPath)
  try {
    const sourcePath = join(rootPath, 'source.pdf')
    await writeSamplePdf(sourcePath)

    const result = (await officeTools.edit_pdf_document.execute(
      {
        inputPath: 'source.pdf',
        outputPath: 'out/edited.pdf',
        pageSelection: [2],
        rotatePages: [{ page: 2, degrees: 90 }],
        textStamps: [
          {
            text: 'APPROVED',
            allPages: true,
            x: 48,
            y: 48,
            size: 18,
            color: '16A34A',
            opacity: 0.8,
          },
        ],
        metadata: {
          title: 'Edited PDF',
          author: 'VelarOS Test',
        },
      },
      ctx
    )) as { path: string; kind: string; created: boolean }

    assert.equal(result.kind, 'pdf')
    assert.equal(result.created, true)
    await assertPdf(result.path)

    const editedDocument = await PDFDocument.load(await readFile(result.path))
    assert.equal(editedDocument.getPageCount(), 1)
    assert.equal(editedDocument.getTitle(), 'Edited PDF')
    assert.equal(editedDocument.getAuthor(), 'VelarOS Test')
    assert.equal(editedDocument.getPage(0).getRotation().angle, 90)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

// ─────────────────────────────────────────────
// Security
// ─────────────────────────────────────────────

test('Office tools reject output paths outside the workspace', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-office-sec-'))
  const ctx = createToolContext(rootPath)
  try {
    await assert.rejects(
      () =>
        officeTools.create_word_document.execute(
          {
            outputPath: '../outside.docx',
            blocks: [{ kind: 'paragraph', text: 'outside' }],
          },
          ctx
        ),
      /路径超出工作区范围/
    )
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
