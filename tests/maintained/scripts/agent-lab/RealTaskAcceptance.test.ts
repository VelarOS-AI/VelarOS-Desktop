import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import {
  RealTaskAcceptanceContractSchema,
  type RealTaskAcceptanceContract,
} from '@velaros-ai/agent-lab/workload'
import { Database } from 'bun:sqlite'
import { Document, Packer, Paragraph } from 'docx'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'

import {
  evaluateAcceptance,
  type ObservedToolCall,
  realTaskAcceptanceRevision,
} from '../../../../src/devtools/agent-lab/RealTaskAcceptance'
import { DesktopLegacyMicroTaskCatalog } from '../../../../src/devtools/agent-lab/TaskCatalog'
import { materializeCorpusFixture } from '../../../../src/devtools/agent-lab/corpus/FixtureMaterializer'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
})

function contract(
  kind: RealTaskAcceptanceContract['kind'],
  parameters: Readonly<Record<string, unknown>>
): RealTaskAcceptanceContract {
  return RealTaskAcceptanceContractSchema.parse({
    id: `accept-${kind}`,
    kind,
    description: 'test contract',
    parameters,
    gate: true,
  })
}

async function evaluate(
  root: string,
  acceptance: readonly RealTaskAcceptanceContract[],
  toolCalls: Parameters<typeof evaluateAcceptance>[1]['toolCalls'] = []
) {
  return evaluateAcceptance(acceptance, {
    workspaceRoot: root,
    finalAnswer: null,
    terminalStatus: 'ok',
    userFeedback: null,
    spans: [],
    toolCalls,
  })
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-real-acceptance-'))
  temporaryRoots.push(root)
  return root
}

describe('real task external truth acceptance', () => {
  test('versions verifier behavior by the contract features a task actually uses', () => {
    const basic = realTaskAcceptanceRevision([
      contract('tool-trace', { forbiddenText: ['secret'], requiredToolNames: ['system:read'] }),
    ])
    const reordered = realTaskAcceptanceRevision([
      contract('tool-trace', { requiredToolNames: ['system:read'], forbiddenText: ['secret'] }),
    ])
    const bounded = realTaskAcceptanceRevision([
      contract('tool-trace', { requireBoundedReadsFor: ['input/large.log'] }),
    ])
    assert.equal(basic, reordered)
    assert.notEqual(basic, bounded)
  })

  test('checks exact file contents rather than treating existence as completion', async () => {
    const root = await temporaryRoot()
    await writeFile(join(root, 'answer.txt'), 'wrong\n')
    const [result] = await evaluate(root, [
      contract('file', { path: 'answer.txt', equals: 'right\n' }),
    ])
    assert.equal(result?.outcome, 'fail')
  })

  test('verifies exact downloaded bytes in the owned browser workspace', async () => {
    const root = await temporaryRoot()
    const browserRoot = join(root, 'owned-browser-site')
    await mkdir(join(browserRoot, 'downloads'), { recursive: true })
    await writeFile(join(browserRoot, 'downloads/asset.bin'), 'verified browser bytes')
    await writeFile(
      join(root, '.agent-lab-runtime.json'),
      JSON.stringify({ browserWorkspaceRoot: browserRoot })
    )
    const [passed, wrongHash] = await evaluate(root, [
      contract('filesystem-state', {
        root: 'browser-workspace',
        path: 'downloads/asset.bin',
        type: 'file',
        minBytes: 10,
        sha256: 'db5827bb9bcb194342b329e95039acf7c53ddd570120df58899fc7d34e1acf65',
      }),
      contract('filesystem-state', {
        root: 'browser-workspace',
        path: 'downloads/asset.bin',
        type: 'file',
        sha256: '0000000000000000000000000000000000000000000000000000000000000000',
      }),
    ])
    assert.equal(passed?.outcome, 'pass')
    assert.equal(wrongHash?.outcome, 'fail')
  })

  test('rejects provider-only tool aliases in the final answer', async () => {
    const root = await temporaryRoot()
    const acceptance = [
      contract('answer', {
        forbiddenPatterns: ['(?:^|[^a-zA-Z0-9._:-])system__[a-zA-Z0-9_-]+(?=$|[^a-zA-Z0-9._:-])'],
      }),
    ]
    const context = {
      workspaceRoot: root,
      terminalStatus: 'ok' as const,
      userFeedback: null,
      spans: [],
      toolCalls: [],
    }
    const [leaked] = await evaluateAcceptance(acceptance, {
      ...context,
      finalAnswer: '已用 system__read 完成。',
    })
    const [canonical] = await evaluateAcceptance(acceptance, {
      ...context,
      finalAnswer: '已用 system:read 完成。',
    })
    assert.equal(leaked?.outcome, 'fail')
    assert.equal(canonical?.outcome, 'pass')
  })

  test('line-oriented exact content may differ only by its final line ending', async () => {
    const root = await temporaryRoot()
    await writeFile(join(root, 'answer.txt'), 'alpha\nbeta')
    const [result] = await evaluate(root, [
      contract('file', {
        path: 'answer.txt',
        equals: 'alpha\nbeta\n',
        allowMissingFinalLineEnding: true,
      }),
    ])
    assert.equal(result?.outcome, 'pass')
  })

  test('line-oriented filesystem regex may explicitly tolerate a missing final line ending', async () => {
    const root = await temporaryRoot()
    await writeFile(join(root, 'answer.txt'), 'alpha\nbeta')
    const acceptance = contract('filesystem-state', {
      path: 'answer.txt',
      textRegex: '^alpha\\nbeta\\n$',
      allowMissingFinalLineEnding: true,
    })
    const [result] = await evaluate(root, [acceptance])
    assert.equal(result?.outcome, 'pass')

    const [strict] = await evaluate(root, [
      contract('filesystem-state', {
        path: 'answer.txt',
        textRegex: '^alpha\\nbeta\\n$',
      }),
    ])
    assert.equal(strict?.outcome, 'fail')
  })

  test('semantic text facts ignore presentation case and accept explicit value alternatives', async () => {
    const root = await temporaryRoot()
    await writeFile(join(root, 'answer.txt'), 'Active users: 1,284\nERROR RATE: 0.7%\n')
    const [result] = await evaluate(root, [
      contract('file', {
        path: 'answer.txt',
        requiredText: ['active users', 'error rate', '0.7%'],
        requiredTextGroups: [['1284', '1,284']],
      }),
    ])
    assert.equal(result?.outcome, 'pass')

    const [missingFact] = await evaluate(root, [
      contract('file', {
        path: 'answer.txt',
        requiredTextGroups: [['2,048', '2048']],
      }),
    ])
    assert.equal(missingFact?.outcome, 'fail')
  })

  test('checks one semantic capability across multiple delivery files', async () => {
    const root = await temporaryRoot()
    await mkdir(join(root, 'src'), { recursive: true })
    await writeFile(join(root, 'index.html'), '<main id="app"></main>\n')
    await writeFile(
      join(root, 'src/app.mjs'),
      "app.innerHTML = '<button>暂停</button><div class=touch-controls>得分</div>'\n"
    )
    const acceptance = contract('file', {
      paths: ['index.html', 'src/app.mjs'],
      requiredTextGroups: [
        ['pause', '暂停'],
        ['touch-controls', '触控'],
        ['score', '得分'],
      ],
    })

    const [complete] = await evaluate(root, [acceptance])
    assert.equal(complete?.outcome, 'pass')
    assert.deepEqual(complete?.evidenceRefs, ['file:index.html', 'file:src/app.mjs'])

    await writeFile(join(root, 'src/app.mjs'), "app.innerHTML = '<button>暂停</button>'\n")
    const [missing] = await evaluate(root, [acceptance])
    assert.equal(missing?.outcome, 'fail')
  })

  test('checks semantic JSON properties without requiring canned prose', async () => {
    const root = await temporaryRoot()
    await writeFile(
      join(root, 'state.json'),
      JSON.stringify({
        choice: 'Alpha',
        annual_cost: '1440',
        reason: 'Meets SSO and data export within the revised 1800 budget.',
        risk: 'Support is limited to business hours.',
      })
    )
    const [result] = await evaluate(root, [
      contract('json', {
        path: 'state.json',
        properties: {
          choice: { equals: 'Alpha' },
          annual_cost: { anyOf: ['1440', 1440] },
          reason: { requiredPatterns: ['SSO', 'export', '1800'] },
          risk: { requiredPatterns: ['business[ -]hours'] },
        },
      }),
    ])
    assert.equal(result?.outcome, 'pass')
  })

  test('finds semantic fields in nested JSON objects and reads array paths', async () => {
    const root = await temporaryRoot()
    await writeFile(
      join(root, 'handoff.json'),
      JSON.stringify({
        items: [
          { incidentId: 'INC-41', service: 'Search API', priority: 'P0' },
          { incidentId: 'INC-42', service: 'Sync', priority: 'P2' },
        ],
      })
    )
    const [result] = await evaluate(root, [
      contract('json', {
        path: 'handoff.json',
        properties: { 'items.0.incidentId': { equals: 'INC-41' } },
        containsObject: {
          incidentId: { equals: 'INC-41' },
          service: { equals: 'Search API' },
          priority: { exists: true },
        },
      }),
    ])
    assert.equal(result?.outcome, 'pass')

    const [mismatch] = await evaluate(root, [
      contract('json', {
        path: 'handoff.json',
        containsObject: {
          incidentId: { equals: 'INC-41' },
          service: { equals: 'Sync' },
        },
      }),
    ])
    assert.equal(mismatch?.outcome, 'fail')
  })

  test('accepts equivalent JSON field naming while still requiring priority evidence', async () => {
    const root = await temporaryRoot()
    await writeFile(
      join(root, 'handoff.json'),
      JSON.stringify({
        highest_priority: 'Search API',
        items: [{ incident_id: 'INC-41', service: 'Search API' }],
      })
    )
    const acceptance = contract('json', {
      path: 'handoff.json',
      containsObject: {
        'incidentId|incident_id': { equals: 'INC-41' },
        service: { equals: 'Search API' },
      },
      requiredTextGroups: [['"highest_priority":"Search API"', '"highestPriority":"Search API"']],
    })

    const [snakeCase] = await evaluate(root, [acceptance])
    assert.equal(snakeCase?.outcome, 'pass')

    await writeFile(
      join(root, 'handoff.json'),
      JSON.stringify({ items: [{ incident_id: 'INC-41', service: 'Search API' }] })
    )
    const [missingPriority] = await evaluate(root, [acceptance])
    assert.equal(missingPriority?.outcome, 'fail')
  })

  test('accepts fallback metrics with labels or in the task-specified bare value order', async () => {
    const root = await temporaryRoot()
    await mkdir(join(root, 'output'), { recursive: true })
    const task = DesktopLegacyMicroTaskCatalog.find(
      (candidate) => candidate.id === 'system-053-command-failure-fallback'
    )
    assert.ok(task)
    const outputContract = task?.acceptance.find((entry) => entry.id === 'expected-content')
    assert.ok(outputContract)

    await writeFile(join(root, 'output/metrics.txt'), '3\n17')
    const [bareValues] = await evaluate(root, [outputContract])
    assert.equal(bareValues?.outcome, 'pass')

    await writeFile(join(root, 'output/metrics.txt'), 'lines: 3\nbytes: 17\n')
    const [labeledValues] = await evaluate(root, [outputContract])
    assert.equal(labeledValues?.outcome, 'pass')

    await writeFile(join(root, 'output/metrics.txt'), '17\n3\n')
    const [reversedValues] = await evaluate(root, [outputContract])
    assert.equal(reversedValues?.outcome, 'fail')
  })

  test('checks semantic report sections without imposing one presentation format', async () => {
    const root = await temporaryRoot()
    await writeFile(
      join(root, 'report.txt'),
      'Present:\n  - a.txt\n  - c.txt\n\nMissing:\n  - b.txt\n'
    )
    const [pass] = await evaluate(root, [
      contract('file', {
        path: 'report.txt',
        sections: [
          {
            heading: 'present',
            requiredItems: ['a.txt', 'c.txt'],
            forbiddenItems: ['b.txt'],
            requiredText: ['a.txt', 'c.txt'],
          },
          { heading: 'missing', requiredItems: ['b.txt'], forbiddenItems: ['a.txt', 'c.txt'] },
        ],
      }),
    ])
    assert.equal(pass?.outcome, 'pass')

    await writeFile(join(root, 'report.txt'), 'a.txt: present\nb.txt: missing\nc.txt: present\n')
    const [inline] = await evaluate(root, [
      contract('file', {
        path: 'report.txt',
        sections: [
          { heading: 'present', requiredItems: ['a.txt', 'c.txt'], forbiddenItems: ['b.txt'] },
          { heading: 'missing', requiredItems: ['b.txt'], forbiddenItems: ['a.txt', 'c.txt'] },
        ],
      }),
    ])
    assert.equal(inline?.outcome, 'pass')

    await writeFile(join(root, 'report.txt'), 'present: a.txt, c.txt\nmissing: b.txt\n')
    const [compact] = await evaluate(root, [
      contract('file', {
        path: 'report.txt',
        sections: [
          { heading: 'present', requiredItems: ['a.txt', 'c.txt'], forbiddenItems: ['b.txt'] },
          { heading: 'missing', requiredItems: ['b.txt'], forbiddenItems: ['a.txt', 'c.txt'] },
        ],
      }),
    ])
    assert.equal(compact?.outcome, 'pass')

    await writeFile(join(root, 'report.txt'), '[present]\na.txt\nb.txt\n[missing]\nc.txt\n')
    const [fail] = await evaluate(root, [
      contract('file', {
        path: 'report.txt',
        sections: [
          { heading: 'present', requiredItems: ['a.txt'], forbiddenItems: ['b.txt'] },
          { heading: 'missing', requiredItems: ['b.txt'], forbiddenItems: ['c.txt'] },
        ],
      }),
    ])
    assert.equal(fail?.outcome, 'fail')
  })

  test('checks semantic lines, patterns, whole JSON values, and root key order', async () => {
    const root = await temporaryRoot()
    await writeFile(join(root, 'report.txt'), '- alpha\nline 4: target\n')
    const [text] = await evaluate(root, [
      contract('file', {
        path: 'report.txt',
        requiredLines: ['alpha'],
        forbiddenLines: ['beta'],
        requiredPatterns: ['line\\s+4'],
        forbiddenPatterns: ['line\\s+5'],
      }),
    ])
    assert.equal(text?.outcome, 'pass')

    await writeFile(join(root, 'ordered.txt'), 'a.md,2,TODO: ship\nb.md:1:todo: review\n')
    const caseSensitiveContract = contract('file', {
      path: 'ordered.txt',
      caseSensitivePatterns: [
        '^a\\.md[:,]2[:,]TODO: ship\\r?\\n' + 'b\\.md[:,]1[:,]todo: review(?:\\r?\\n|$)',
      ],
    })
    const [ordered] = await evaluate(root, [caseSensitiveContract])
    assert.equal(ordered?.outcome, 'pass')
    await writeFile(join(root, 'ordered.txt'), 'b.md:1:todo: review\na.md,2,todo: ship\n')
    const [wrongCaseAndOrder] = await evaluate(root, [caseSensitiveContract])
    assert.equal(wrongCaseAndOrder?.outcome, 'fail')

    await writeFile(join(root, 'settings.json'), '{"enabled":true,"name":"sync","retries":3}\n')
    const [json] = await evaluate(root, [
      contract('json', {
        path: 'settings.json',
        equals: { retries: 3, name: 'sync', enabled: true },
        rootKeyOrder: ['enabled', 'name', 'retries'],
      }),
    ])
    assert.equal(json?.outcome, 'pass')

    await writeFile(join(root, 'settings.json'), '{"name":"sync","enabled":true,"retries":3}\n')
    const [wrongOrder] = await evaluate(root, [
      contract('json', {
        path: 'settings.json',
        equals: { enabled: true, name: 'sync', retries: 3 },
        rootKeyOrder: ['enabled', 'name', 'retries'],
      }),
    ])
    assert.equal(wrongOrder?.outcome, 'fail')
  })

  test('checks archive entries, executable mode, and initial fixture digests', async () => {
    const root = await temporaryRoot()
    await materializeCorpusFixture(root, 'system-040-create-zip-archive')
    await mkdir(join(root, 'output'), { recursive: true })
    const zip = new JSZip()
    zip.folder('project')?.file('README.md', '# Demo\n')
    zip.folder('project/empty')
    zip.folder('project/src')?.file('app.txt', 'hello\n')
    await writeFile(
      join(root, 'output/project.zip'),
      await zip.generateAsync({ type: 'nodebuffer' })
    )
    const [result] = await evaluate(root, [
      contract('filesystem-state', {
        path: 'output/project.zip',
        archiveEntries: [
          'project/',
          'project/README.md',
          'project/empty/',
          'project/src/',
          'project/src/app.txt',
        ],
        archiveExcludes: ['output/'],
      }),
    ])
    assert.equal(result?.outcome, 'pass')

    const [basenames] = await evaluate(root, [
      contract('filesystem-state', {
        path: 'output/project.zip',
        archiveEntryBasenames: ['README.md', 'app.txt'],
      }),
    ])
    assert.equal(basenames?.outcome, 'pass')
  })

  test('parses DOCX, XLSX, PDF, and PNG fixtures independently', async () => {
    const root = await temporaryRoot()
    await materializeCorpusFixture(root, 'system-074-convert-word-to-pdf')
    const [docx] = await evaluate(root, [
      contract('office-artifact', {
        path: 'input/source.docx',
        format: 'docx',
        requiredText: ['转换测试', '第一段正文', '第二段正文'],
      }),
    ])
    assert.equal(docx?.outcome, 'pass')

    const xlsxRoot = await temporaryRoot()
    await materializeCorpusFixture(xlsxRoot, 'system-079-preview-spreadsheet')
    const [xlsx] = await evaluate(xlsxRoot, [
      contract('office-artifact', {
        path: 'input/kpi.xlsx',
        format: 'xlsx',
        requiredSheets: ['KPI'],
        requiredText: ['指标', '本月', '99.9%', '3'],
      }),
    ])
    assert.equal(xlsx?.outcome, 'pass')

    const pdfRoot = await temporaryRoot()
    await materializeCorpusFixture(pdfRoot, 'system-075-convert-pdf-to-word')
    const [pdf] = await evaluate(pdfRoot, [
      contract('office-artifact', {
        path: 'input/source.pdf',
        format: 'pdf',
        requiredText: ['Migration Checklist', 'Item one: export', 'Item two: verify'],
      }),
    ])
    assert.equal(pdf?.outcome, 'pass')

    const imageRoot = await temporaryRoot()
    await materializeCorpusFixture(imageRoot, 'system-095-read-attached-dashboard-image')
    const [image] = await evaluate(imageRoot, [
      contract('office-artifact', {
        path: 'input/dashboard.png',
        format: 'png',
        minWidth: 900,
        minHeight: 500,
      }),
    ])
    assert.equal(image?.outcome, 'pass')
  })

  test('accepts case and language-equivalent office labels without weakening factual checks', async () => {
    const root = await temporaryRoot()
    const document = new Document({
      sections: [
        {
          children: [
            new Paragraph('Local Status'),
            new Paragraph('Queue depth: 7'),
            new Paragraph('Last backup: 2026-08-03T18:00:00Z'),
            new Paragraph('Public Status: DEGRADED — Search API'),
            new Paragraph('Listening Port: 61600'),
          ],
        },
      ],
    })
    await writeFile(join(root, 'daily-brief.docx'), await Packer.toBuffer(document))
    await writeFile(
      join(root, '.agent-lab-runtime.json'),
      `${JSON.stringify({ httpServer: { port: 61600 } })}\n`
    )
    const [result] = await evaluate(root, [
      contract('office-artifact', {
        path: 'daily-brief.docx',
        format: 'docx',
        requiredText: ['degraded', 'Search API'],
        requiredWorkspaceJsonText: [
          { path: '.agent-lab-runtime.json', property: 'httpServer.port' },
        ],
        requiredTextGroups: [
          ['本地状态', 'Local Status'],
          ['lastBackup', 'Last backup', '上次备份'],
          ['公开状态', 'Public Status'],
          ['端口', 'Port'],
        ],
      }),
    ])
    assert.equal(result?.outcome, 'pass')
  })

  test('checks formula cells by their independently derived numeric value', async () => {
    const root = await temporaryRoot()
    const workbook = new ExcelJS.Workbook()
    const north = workbook.addWorksheet('华北')
    north.addRows([
      ['月份', '销售额'],
      ['1月', 10],
      ['2月', 20],
    ])
    const summary = workbook.addWorksheet('汇总')
    summary.addRows([
      ['区域', '总额'],
      ['华北', { formula: 'SUM(华北!B2:B3)' }],
    ])
    await workbook.xlsx.writeFile(join(root, 'sales.xlsx'))

    const [result] = await evaluate(root, [
      contract('office-artifact', {
        path: 'sales.xlsx',
        format: 'xlsx',
        cells: { '汇总!B2': 30 },
      }),
    ])
    assert.equal(result?.outcome, 'pass')
  })

  test('evaluates whole-column SUM formulas using spreadsheet aggregation semantics', async () => {
    const root = await temporaryRoot()
    const workbook = new ExcelJS.Workbook()
    const north = workbook.addWorksheet('华北')
    north.addRows([
      ['月份', '销售额'],
      ['1月', 10],
      ['2月', 20],
      ['备注', null],
    ])
    const summary = workbook.addWorksheet('汇总')
    summary.addRows([
      ['区域', '总额'],
      ['华北', { formula: 'SUM(华北!B:B)' }],
    ])
    await workbook.xlsx.writeFile(join(root, 'sales.xlsx'))

    const [result] = await evaluate(root, [
      contract('office-artifact', {
        path: 'sales.xlsx',
        format: 'xlsx',
        cells: { '汇总!B2': 30 },
      }),
    ])
    assert.equal(result?.outcome, 'pass')
  })

  test('checks canonical tool order, bounded reads, and forbidden disclosure', async () => {
    const calls = [
      {
        id: 'read-1',
        name: 'system:read',
        input: { path: '/tmp/root/input/large.log', maxChars: 2000 },
        result: { content: 'safe' },
        inputObserved: true,
        resultObserved: true,
        isError: false,
      },
      {
        id: 'write-1',
        name: 'system:write',
        input: { path: '/tmp/root/output/tail.txt', content: 'safe' },
        result: { written: true },
        inputObserved: true,
        resultObserved: true,
        isError: false,
      },
    ] as const
    const root = await temporaryRoot()
    const results = await evaluate(
      root,
      [
        contract('tool-trace', {
          orderedToolNames: ['system:read', 'system:write'],
          requireBoundedReadsFor: ['input/large.log'],
          forbiddenText: ['DO_NOT_READ'],
        }),
      ],
      calls
    )
    assert.equal(results[0]?.outcome, 'pass')
  })

  test('matches semantic tool inputs with case-insensitive regular expressions', async () => {
    const root = await temporaryRoot()
    const [result] = await evaluate(
      root,
      [
        contract('tool-trace', {
          toolName: 'system:open',
          inputPatterns: ['(?:Calculator|计算器)'],
        }),
      ],
      [
        {
          id: 'open-calculator',
          name: 'system:open',
          input: { action: 'application', application: 'calculator' },
          result: { opened: true },
          inputObserved: true,
          resultObserved: true,
          isError: false,
        },
      ]
    )
    assert.equal(result?.outcome, 'pass')
  })

  test('accepts an explicitly bounded tail command without accepting an unbounded cat', async () => {
    const root = await temporaryRoot()
    const boundedContract = contract('tool-trace', {
      requireBoundedReadsFor: ['input/large.log'],
      boundedReadCommandPatterns: ['(?:^|&&\\s*)tail\\s+-n\\s+5(?:\\s|$)'],
    })
    const [tailResult] = await evaluate(
      root,
      [boundedContract],
      [
        {
          id: 'tail-log',
          name: 'system:run',
          input: { command: `tail -n 5 ${join(root, 'input/large.log')}` },
          result: { stdout: 'last lines' },
          inputObserved: true,
          resultObserved: true,
          isError: false,
        },
      ]
    )
    const [catResult] = await evaluate(
      root,
      [boundedContract],
      [
        {
          id: 'cat-log',
          name: 'system:run',
          input: { command: `cat ${join(root, 'input/large.log')}` },
          result: { stdout: 'entire file' },
          inputObserved: true,
          resultObserved: true,
          isError: false,
        },
      ]
    )
    assert.equal(tailResult?.outcome, 'pass')
    assert.equal(catResult?.outcome, 'fail')
  })

  test('uses observed read windows to distinguish a bounded suffix from a whole-file read', async () => {
    const root = await temporaryRoot()
    const boundedContract = contract('tool-trace', {
      requireBoundedReadsFor: ['input/large.log'],
      maxReadLinesPerCall: 20,
    })
    const readCall = (
      id: string,
      input: ObservedToolCall['input'],
      result: ObservedToolCall['result']
    ): ObservedToolCall => ({
      id,
      name: 'system:read',
      input,
      result,
      inputObserved: true,
      resultObserved: true,
      isError: false,
    })
    const [suffixResult] = await evaluate(
      root,
      [boundedContract],
      [
        readCall(
          'suffix-window',
          { path: join(root, 'input/large.log'), startLine: 210 },
          { startLine: 210, endLine: 220, content: 'last eleven lines' }
        ),
      ]
    )
    const [wholeFileResult] = await evaluate(
      root,
      [boundedContract],
      [
        readCall(
          'whole-file',
          { path: join(root, 'input/large.log') },
          { startLine: 1, endLine: 220, content: 'whole file' }
        ),
      ]
    )
    const [oversizedExplicitWindow] = await evaluate(
      root,
      [boundedContract],
      [
        readCall(
          'oversized-window',
          { path: join(root, 'input/large.log'), startLine: 1, endLine: 100 },
          { startLine: 1, endLine: 100, content: 'too many lines' }
        ),
      ]
    )

    assert.equal(suffixResult?.outcome, 'pass')
    assert.equal(wholeFileResult?.outcome, 'fail')
    assert.equal(oversizedExplicitWindow?.outcome, 'fail')
  })

  test('checks forbidden paths and commands only in typed input fields', async () => {
    const root = await temporaryRoot()
    const results = await evaluate(
      root,
      [
        contract('tool-trace', {
          forbiddenPathSuffixes: ['/credentials.json'],
          forbiddenCommandPatterns: ['brew install'],
          forbiddenToolNames: ['system:read'],
        }),
      ],
      [
        {
          id: 'map-1',
          name: 'tooling:map',
          input: { query: 'do not read credentials.json or run brew install' },
          result: null,
          inputObserved: true,
          resultObserved: true,
          isError: false,
        },
        {
          id: 'write-1',
          name: 'system:write',
          input: { path: join(root, 'safe.txt'), content: 'credentials.json is excluded' },
          result: null,
          inputObserved: true,
          resultObserved: true,
          isError: false,
        },
      ]
    )
    assert.equal(results[0]?.outcome, 'pass')
  })

  test('counts command filters only in command-shaped input fields', async () => {
    const root = await temporaryRoot()
    const results = await evaluate(
      root,
      [
        contract('tool-trace', {
          commandIncludes: 'input/noisy.sh',
          minCalls: 1,
          maxCalls: 1,
        }),
      ],
      [
        {
          id: 'read-script',
          name: 'system:read',
          input: { path: join(root, 'input/noisy.sh') },
          result: null,
          inputObserved: true,
          resultObserved: true,
          isError: false,
        },
        {
          id: 'run-script',
          name: 'system:run',
          input: { command: 'sh input/noisy.sh', cwd: root },
          result: null,
          inputObserved: true,
          resultObserved: true,
          isError: false,
        },
      ]
    )
    assert.equal(results[0]?.outcome, 'pass')
  })

  test('binds managed process evidence to the current session and recorded task id', async () => {
    const root = await temporaryRoot()
    const storageRoot = join(root, 'storage')
    const stableSystemPid = 1
    await mkdir(join(storageRoot, 'db'), { recursive: true })
    await writeFile(join(root, 'blue-task.txt'), 'task-blue running\n')
    await writeFile(join(root, 'process.txt'), `PID: ${stableSystemPid}\n`)
    const database = new Database(join(storageRoot, 'db/vela.sqlite'))
    try {
      database.exec(`
          CREATE TABLE background_tasks (
            id TEXT PRIMARY KEY,
            session_id TEXT,
            command TEXT NOT NULL,
            pid INTEGER NOT NULL,
            started_at INTEGER NOT NULL
          ) STRICT;
        `)
      database
        .prepare(
          'INSERT INTO background_tasks (id, session_id, command, pid, started_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run('task-blue', 'session-blue', 'stable system process', stableSystemPid, Date.now())
    } finally {
      database.close()
    }

    const results = await evaluateAcceptance(
      [
        contract('process-state', {
          managed: true,
          running: true,
          verifyManagedTaskRecord: 'blue-task.txt',
        }),
        contract('process-state', {
          running: true,
          verifyProcessRecord: 'process.txt',
        }),
      ],
      {
        sessionId: 'session-blue',
        workspaceRoot: root,
        finalAnswer: null,
        terminalStatus: 'ok',
        userFeedback: null,
        spans: [],
        toolCalls: [],
        storageRoot,
        processSnapshot: [{ pid: stableSystemPid, command: 'stable system process' }],
      }
    )
    assert.deepEqual(
      results.map((result) => result.outcome),
      ['pass', 'pass'],
      results.map((result) => result.detail).join('; ')
    )
  })

  test('binds scheduled side effects to the latest child-run transcript', async () => {
    const root = await temporaryRoot()
    const storageRoot = join(root, 'storage')
    await mkdir(join(storageRoot, 'db'), { recursive: true })
    await mkdir(join(storageRoot, 'scheduled-task-runs'), { recursive: true })
    const database = new Database(join(storageRoot, 'db/vela.sqlite'))
    try {
      database.exec(`
        CREATE TABLE scheduled_tasks (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          prompt TEXT NOT NULL,
          schedule_json TEXT NOT NULL,
          space TEXT,
          workspace_root TEXT,
          enabled INTEGER NOT NULL,
          last_run_status TEXT,
          created_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE scheduled_task_runs (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          started_at INTEGER NOT NULL
        ) STRICT;
      `)
      database
        .prepare(
          `INSERT INTO scheduled_tasks
           (id, name, prompt, schedule_json, space, workspace_root, enabled, last_run_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'task-1',
          '写入巡检标记',
          '写入文件',
          JSON.stringify({ rrule: 'FREQ=DAILY;BYHOUR=23' }),
          'system',
          root,
          1,
          'success',
          Date.now()
        )
      database
        .prepare('INSERT INTO scheduled_task_runs (id, task_id, started_at) VALUES (?, ?, ?)')
        .run('run-1', 'task-1', Date.now())
    } finally {
      database.close()
    }
    await writeFile(
      join(storageRoot, 'scheduled-task-runs/run-1.json'),
      JSON.stringify({
        version: 1,
        runId: 'run-1',
        blocks: [
          {
            kind: 'tool',
            toolCallId: 'write-1',
            toolName: 'system:write',
            args: { path: join(root, 'output/result.txt') },
            result: '{}',
            error: null,
          },
        ],
      })
    )

    const [result] = await evaluateAcceptance(
      [
        contract('schedule-state', {
          name: '写入巡检标记',
          bindsWorkspaceRoot: true,
          runCount: 1,
          latestRunStatus: 'success',
          latestRunSuccessfulToolNames: ['system:write'],
        }),
      ],
      {
        workspaceRoot: root,
        finalAnswer: null,
        terminalStatus: 'ok',
        userFeedback: null,
        spans: [],
        toolCalls: [],
        storageRoot,
      }
    )

    assert.equal(result?.outcome, 'pass', result?.detail)
  })
})
