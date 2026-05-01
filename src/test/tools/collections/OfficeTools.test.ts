import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import type { ToolContext } from '../../../main/tools/ToolTypes'
import { officeTools } from '../../../main/tools/collections/OfficeTools'

function createToolContext(rootPath: string): ToolContext {
  let activeRootPath = rootPath

  return {
    abortSignal: new AbortController().signal,
    log: {} as never,
    windowId: 1,
    sessionId: 'office-test',
    locale: 'zh-CN',
    grantedPermissions: new Set(['fs:read', 'fs:write']),
    hasWorkspaceRoot: () => true,
    isBrowserModeActive: () => false,
    isToolSystemEnabled: () => true,
    codingSession: {
      recordToolResult: () => undefined,
      consumePostEditReminderMessage: () => null,
      consumeFailedVerificationReminderMessage: () => null,
      recordVerificationPlanResult: () => undefined,
      recordVerificationFailure: () => undefined,
      getSnapshot: () => ({}) as never,
      enableToolCategories: (categories) => categories,
      hasToolCategoryAccess: () => true,
      getEnabledToolCategories: () => ['office'],
    },
    memory: {} as never,
    knowledge: {} as never,
    workspace: {
      getRootPath: () => activeRootPath,
      runInDirectory: async (path: string, action: () => Promise<unknown>) => {
        const previousRootPath = activeRootPath
        activeRootPath = resolve(activeRootPath, path)
        try {
          return await action()
        } finally {
          activeRootPath = previousRootPath
        }
      },
    } as never,
    browser: {} as never,
    system: {} as never,
    governance: {} as never,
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
    query: async () => '',
  }
}

async function assertOfficeZip(path: string): Promise<void> {
  const data = await readFile(path)
  assert.equal(data.subarray(0, 2).toString('utf8'), 'PK')
  assert.ok(data.byteLength > 1000)
}

// ─────────────────────────────────────────────
// Word
// ─────────────────────────────────────────────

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
              { text: 'Styled bullet', runs: [{ text: 'Styled', bold: true, color: 'FF6600' }], level: 0 },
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

// ─────────────────────────────────────────────
// PPT
// ─────────────────────────────────────────────

test('PPT: generates pptx with free-form elements (text, table, shape)', async () => {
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
                x: 0.5, y: 0.3, w: 12, h: 0.8,
                options: { fontSize: 36, bold: true, color: '1E3A8A', fontFace: 'Aptos Display', align: 'center' },
              },
              {
                kind: 'text',
                value: 'Generated by VelarOS · Full style control',
                x: 0.5, y: 1.2, w: 12, h: 0.4,
                options: { fontSize: 14, color: '6B7280', align: 'center' },
              },
              {
                kind: 'shape',
                shape: 'rect',
                x: 0.5, y: 6.8, w: 12, h: 0.04,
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
                x: 0.5, y: 0.3, w: 12, h: 0.6,
                options: { fontSize: 24, bold: true, color: '111827' },
              },
              {
                kind: 'text',
                value: [
                  { text: 'Bold red  ', options: { bold: true, color: 'DC2626' } },
                  { text: 'italic blue  ', options: { italic: true, color: '2563EB' } },
                  { text: 'normal', options: { color: '374151' } },
                ],
                x: 0.5, y: 1.2, w: 12, h: 0.5,
                options: { fontSize: 18 },
              },
              {
                kind: 'table',
                rows: [
                  [
                    { text: 'Feature', options: { bold: true, fill: { color: '1E40AF' }, color: 'FFFFFF' } },
                    { text: 'Support', options: { bold: true, fill: { color: '1E40AF' }, color: 'FFFFFF' } },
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
                x: 0.5, y: 2.0, w: 12, h: 3.0,
                options: { fontSize: 14, border: { color: 'D1D5DB', pt: 1 } },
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
                { value: 85000,  numFmt: '"¥"#,##0.00' },
                { formula: 'C2-D2', numFmt: '"¥"#,##0.00', font: { color: '16A34A', bold: true } },
              ],
              [
                { value: '2月', alignment: { horizontal: 'center' } },
                { value: 135000, numFmt: '"¥"#,##0.00' },
                { value: 90000,  numFmt: '"¥"#,##0.00' },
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
                { formula: 'SUM(E2:E3)', numFmt: '"¥"#,##0.00', font: { bold: true, color: '16A34A' } },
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
              [
                { dateValue: '2026-05-01T00:00:00Z', numFmt: 'yyyy-mm-dd' },
                null,
                null,
              ],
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
