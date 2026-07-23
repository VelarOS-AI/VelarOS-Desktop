// 用途:直连真实 LocalSystemKernel 实测系统工具(单元级,无真实模型;agent 级用 tools/agent-lab)。
// 系统工具实测驱动：直接走真实 LocalSystemKernel，注册「基础 + 扩展」全部系统工具。
// 用法：bun scripts/tooltest-driver.mjs <batchName>
import { runToolCollectionCli } from '../packages/core/src/cli/index.ts'
import { systemExtensionTools, systemTools } from '../packages/system-tools/src/index.ts'
import { createLocalSystemKernel } from '../packages/system-tools/src/kernel/LocalSystemKernel.ts'

const allSystemTools = { ...systemTools, ...systemExtensionTools }

function createCtx(cwd) {
  return {
    abortSignal: new AbortController().signal,
    workspace: {
      prepareWorkspaceSwitch: async (targetPath, reason) => ({
        approved: true,
        rootPath: targetPath,
        switched: false,
        alreadyAuthorized: true,
        rejectionMessage: null,
        message: reason,
        autoApproved: true,
        authorizationScope: 'workspace',
      }),
    },
    codingSession: {
      enableToolCategories: (categories) => categories,
      getEnabledToolCategories: () => ['system-control'],
    },
    execution: null,
    system: createLocalSystemKernel({ cwd }),
  }
}

function runSystemToolsCli(argv) {
  return runToolCollectionCli(argv, {
    namespace: 'system',
    binName: 'velaros-system',
    tools: allSystemTools,
    cwd: process.cwd(),
    createContext: ({ cwd }) => createCtx(cwd),
  })
}

const PICK = [
  'path',
  'bytes',
  'created',
  'changed',
  'truncated',
  'totalChars',
  'returnedChars',
  'totalLines',
  'endLine',
  'startLine',
  'hasMore',
  'replacements',
  'matches',
  'count',
  'entries',
  'items',
  'error',
  'reason',
  'message',
  'code',
  'truncatedReason',
]

async function call(tool, args) {
  const res = await runSystemToolsCli(['tools', 'call', tool, '--args-json', JSON.stringify(args)])
  let parsed
  try {
    parsed = JSON.parse(res.text)
  } catch {
    return `PARSE_ERR exit=${res.exitCode} ${res.text.slice(0, 200)}`
  }
  const status = parsed.status
  const r = parsed.result ?? parsed.error ?? {}
  const brief = {}
  for (const k of PICK)
    if (r && typeof r === 'object' && k in r)
      brief[k] = Array.isArray(r[k]) ? `[${r[k].length}]` : r[k]
  return `${status} | ${JSON.stringify(brief)}`.slice(0, 320)
}

async function run(cases) {
  for (const [label, tool, args] of cases) {
    const out = await call(tool, args)
    console.info(`${label.padEnd(20)} ${out}`)
  }
}

const D = '/tmp/velar-tt'
const batches = {
  write: [
    ['1 new', 'write', { path: `${D}/w1.txt`, content: 'hello\n' }],
    ['2 overwrite=F', 'write', { path: `${D}/w1.txt`, content: 'x' }],
    ['3 overwrite=T', 'write', { path: `${D}/w1.txt`, content: 'world\n', overwrite: true }],
    ['4 nested', 'write', { path: `${D}/a/b/c/deep.txt`, content: 'deep\n' }],
    ['5 null-byte', 'write', { path: `${D}/w2.txt`, content: 'a\u0000b' }],
    ['6 maxBytes2', 'write', { path: `${D}/w3.txt`, content: 'toolong', maxBytes: 2 }],
    ['7 empty', 'write', { path: `${D}/w4.txt`, content: '' }],
    ['8 readback', 'read', { path: `${D}/w1.txt` }],
    [
      '9 sensitive~/.',
      'write',
      { path: '~/.velar-tt-sens/probe.txt', content: 's\n', overwrite: true },
    ],
    [
      '10 stress1.5MB',
      'write',
      { path: `${D}/big_w.txt`, content: 'x'.repeat(1_500_000), maxBytes: 2_000_000 },
    ],
    ['11 over-default', 'write', { path: `${D}/big_w2.txt`, content: 'x'.repeat(1_200_000) }],
  ],
  edit: [
    ['setup', 'write', { path: `${D}/e.txt`, content: 'foo bar foo\nbaz\n', overwrite: true }],
    ['1 basic', 'edit', { path: `${D}/e.txt`, oldText: 'bar', newText: 'BAR' }],
    ['2 not-found', 'edit', { path: `${D}/e.txt`, oldText: 'zzz', newText: 'x' }],
    ['3 multi-default1', 'edit', { path: `${D}/e.txt`, oldText: 'foo', newText: 'F' }],
    [
      '4 multi-expect2',
      'edit',
      { path: `${D}/e.txt`, oldText: 'foo', newText: 'F', expectedReplacements: 2 },
    ],
    ['5 missing-file', 'edit', { path: `${D}/nope.txt`, oldText: 'a', newText: 'b' }],
    ['6 empty-old', 'edit', { path: `${D}/e.txt`, oldText: '', newText: 'x' }],
    ['7 readback', 'read', { path: `${D}/e.txt` }],
  ],
  list: [
    ['1 dir', 'list', { path: D, limit: 100 }],
    ['2 missing', 'list', { path: `${D}/nope`, limit: 100 }],
    ['3 file-as-dir', 'list', { path: `${D}/w1.txt`, limit: 100 }],
    ['4 empty-dir', 'list', { path: `${D}/adir`, limit: 100 }],
    ['5 home~', 'list', { path: '~', limit: 50 }],
    ['6 recur-noDepth', 'list', { path: D, recursive: true, limit: 100 }],
    ['7 recur+Depth', 'list', { path: D, recursive: true, maxDepth: 3, limit: 200 }],
    ['8 limit1', 'list', { path: D, limit: 1 }],
  ],
  grep: [
    [
      'setup',
      'write',
      { path: `${D}/g.txt`, content: 'alpha\nBeta\ngamma alpha\n', overwrite: true },
    ],
    ['1 match', 'grep', { pattern: 'alpha', path: `${D}/g.txt`, limit: 20 }],
    ['2 nomatch', 'grep', { pattern: 'zzz', path: `${D}/g.txt`, limit: 20 }],
    ['3 regex', 'grep', { pattern: '^B', path: `${D}/g.txt`, regex: true, limit: 20 }],
    ['4 case-i', 'grep', { pattern: 'beta', path: `${D}/g.txt`, caseSensitive: false, limit: 20 }],
    ['5 case-s', 'grep', { pattern: 'beta', path: `${D}/g.txt`, caseSensitive: true, limit: 20 }],
    ['6 missing', 'grep', { pattern: 'a', path: `${D}/nope.txt`, limit: 20 }],
    ['7 dir-recursive', 'grep', { pattern: 'deep', path: D, limit: 20 }],
    ['8 bad-regex', 'grep', { pattern: '[unclosed', path: `${D}/g.txt`, regex: true, limit: 20 }],
    [
      '9 literal-bracket',
      'grep',
      { pattern: '[unclosed', path: `${D}/g.txt`, regex: false, limit: 20 },
    ],
  ],
}

batches.sys = [
  ['ps default', 'ps', {}],
  ['ps ports', 'ps', { include: ['ports'], limit: 5 }],
  ['ps tasks', 'ps', { include: ['tasks'] }],
  ['ps pid1', 'ps', { pid: 1 }],
  ['ps badport', 'ps', { port: 70000 }],
  ['overview', 'get_system_overview', {}],
  ['overview compact', 'get_system_overview', { compact: true }],
  ['bg tasks', 'list_background_tasks', {}],
  ['discover_proj', 'discover_projects', {}],
  ['recent_proj', 'list_recent_projects', {}],
  ['infer_active', 'infer_active_project', {}],
  ['get_proj_ctx', 'get_project_context', {}],
  ['open no-path', 'open', { action: 'open' }],
  ['open reveal-missing', 'open', { action: 'reveal', path: `${D}/nope.txt` }],
  ['open bad-action', 'open', { action: 'frobnicate' }],
]

batches.proj = [
  ['discover', 'discover_projects', { limit: 10 }],
  ['discover-root', 'discover_projects', { roots: [process.cwd()], limit: 10 }],
  ['recent', 'list_recent_projects', { limit: 10 }],
  ['infer', 'infer_active_project', {}],
  ['proj-ctx', 'get_project_context', {}],
  ['proj-ctx-path', 'get_project_context', { projectPath: process.cwd() }],
  ['assoc-proc', 'associate_processes_with_projects', { limit: 5 }],
  ['summarize-env', 'summarize_current_dev_environment', {}],
  ['diagnose', 'diagnose_dev_runtime', {}],
]

batches.diag = [
  ['space "a b"', 'write', { path: `${D}/diag_space.txt`, content: 'a b', overwrite: true }],
  ['tab/nl', 'write', { path: `${D}/diag_ws.txt`, content: 'a\tb\nc', overwrite: true }],
  ['unicode', 'write', { path: `${D}/diag_uni.txt`, content: '中文 café 🚀', overwrite: true }],
  [
    'real-null',
    'write',
    { path: `${D}/diag_null.txt`, content: `a${String.fromCharCode(0)}b`, overwrite: true },
  ],
  ['crlf', 'write', { path: `${D}/diag_crlf.txt`, content: 'a\r\nb', overwrite: true }],
]

const name = process.argv[2]
if (!batches[name]) {
  console.error('unknown batch:', name, '\navailable:', Object.keys(batches).join(', '))
  process.exit(1)
}
await run(batches[name])
