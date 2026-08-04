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
import ExcelJS from 'exceljs'
import JSZip from 'jszip'

import { evaluateAcceptance } from '../../../../../dev/agent-lab/RealTaskAcceptance'
import { materializeCorpusFixture } from '../../../../../dev/agent-lab/corpus/FixtureMaterializer'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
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
  test('checks exact file contents rather than treating existence as completion', async () => {
    const root = await temporaryRoot()
    await writeFile(join(root, 'answer.txt'), 'wrong\n')
    const [result] = await evaluate(root, [contract('file', { path: 'answer.txt', equals: 'right\n' })])
    assert.equal(result?.outcome, 'fail')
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

  test('checks semantic report sections without imposing one presentation format', async () => {
    const root = await temporaryRoot()
    await writeFile(join(root, 'report.txt'), 'Present:\n  - a.txt\n  - c.txt\n\nMissing:\n  - b.txt\n')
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
    await writeFile(join(root, 'output/project.zip'), await zip.generateAsync({ type: 'nodebuffer' }))
    const [result] = await evaluate(root, [
      contract('filesystem-state', {
        path: 'output/project.zip',
        archiveEntries: ['project/', 'project/README.md', 'project/empty/', 'project/src/', 'project/src/app.txt'],
        archiveExcludes: ['output/'],
      }),
    ])
    assert.equal(result?.outcome, 'pass')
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

  test('checks formula cells by their independently derived numeric value', async () => {
    const root = await temporaryRoot()
    const workbook = new ExcelJS.Workbook()
    const north = workbook.addWorksheet('华北')
    north.addRows([['月份', '销售额'], ['1月', 10], ['2月', 20]])
    const summary = workbook.addWorksheet('汇总')
    summary.addRows([['区域', '总额'], ['华北', { formula: 'SUM(华北!B2:B3)' }]])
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
      database.prepare(
        'INSERT INTO background_tasks (id, session_id, command, pid, started_at) VALUES (?, ?, ?, ?, ?)'
      ).run('task-blue', 'session-blue', 'stable system process', stableSystemPid, Date.now())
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
