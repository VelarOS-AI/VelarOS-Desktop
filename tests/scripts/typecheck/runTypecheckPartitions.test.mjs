// 用途：用真实 runner 与独占伪编译进程核对顺序、资源环境、优先级继承和失败退出。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  symlinkSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const sourceDirectory = fileURLToPath(new URL('../../../scripts/typecheck/', import.meta.url))

/** 只复制真实调度器；伪编译器报告自身状态，不创建 TypeScript Program。 */
function fixture(t, { native = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'velaros typecheck runner-'))
  mkdirSync(join(root, 'node_modules/@velaros-ai'), { recursive: true })
  symlinkSync(
    new URL('../../../node_modules/@velaros-ai/engineering', import.meta.url),
    join(root, 'node_modules/@velaros-ai/engineering'),
    'junction'
  )
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'scripts/typecheck')
  mkdirSync(directory, { recursive: true })
  for (const file of ['runTypecheckPartitions.mjs', 'partitions.mjs'])
    copyFileSync(join(sourceDirectory, file), join(directory, file))
  const compiler = join(
    root,
    native ? 'node_modules/@typescript/native/bin/tsc' : 'node_modules/typescript/bin/tsc'
  )
  mkdirSync(dirname(compiler), { recursive: true })
  writeFileSync(
    join(dirname(dirname(compiler)), 'package.json'),
    JSON.stringify({ type: 'commonjs' })
  )
  writeFileSync(
    compiler,
    `const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const args = process.argv.slice(2);
const project = args[args.indexOf('--project') + 1];
const active = path.join(process.cwd(), 'active-compiler');
fs.closeSync(fs.openSync(active, 'wx'));
const append = (event) => fs.appendFileSync(process.env.TYPECHECK_FIXTURE_LOG, JSON.stringify(event) + '\\n');
append({phase:'start',project,args,execArgv:process.execArgv,priority:os.getPriority(),runnerPriority:os.getPriority(process.ppid),memory:process.env.GOMEMLIMIT,cpus:process.env.GOMAXPROCS,marker:process.env.TYPECHECK_FIXTURE_MARKER});
setTimeout(() => {
  append({phase:'end',project});
  fs.rmSync(active);
  if (project === process.env.TYPECHECK_FIXTURE_FAIL) {
    console.error('fixture compiler rejected ' + project);
    process.exitCode = 7;
  }
}, 20);
`
  )
  const log = join(root, 'compiler.jsonl')
  const priorityLog = join(root, 'initial-priority')
  return {
    root,
    run(args = [], { fail, lowPriority = false } = {}) {
      writeFileSync(log, '')
      writeFileSync(priorityLog, 'unrecorded')
      const preload = join(root, 'initial-priority.cjs')
      if (process.platform === 'win32')
        writeFileSync(
          preload,
          `const os = require('node:os');
os.setPriority(os.constants.priority.${lowPriority ? 'PRIORITY_LOW' : 'PRIORITY_NORMAL'});
require('node:fs').writeFileSync(process.env.TYPECHECK_FIXTURE_PRIORITY_LOG, String(os.getPriority()));
`
        )
      const result = spawnSync(
        process.execPath,
        [
          ...(process.platform === 'win32' ? ['--require', preload] : []),
          join(directory, 'runTypecheckPartitions.mjs'),
          ...args,
        ],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 15_000,
          windowsHide: true,
          env: {
            ...process.env,
            TYPECHECK_FIXTURE_LOG: log,
            TYPECHECK_FIXTURE_PRIORITY_LOG: priorityLog,
            TYPECHECK_FIXTURE_MARKER: 'runner-fixture',
            TYPECHECK_FIXTURE_FAIL: fail ?? '',
            GOMEMLIMIT: 'fixture-original-memory',
            GOMAXPROCS: 'fixture-original-cpus',
          },
        }
      )
      const recorded = readFileSync(log, 'utf8').trim()
      const events = recorded ? recorded.split('\n').map(JSON.parse) : []
      return {
        result,
        events,
        initialPriority:
          process.platform === 'win32' ? Number(readFileSync(priorityLog, 'utf8')) : undefined,
      }
    },
  }
}

/** 观察真实编译子进程，Windows 从 runner 继承，POSIX 继续由 nice 降级。 */
function assertChildPriority(event) {
  assert.ok(event.priority >= 10, JSON.stringify(event))
  if (process.platform === 'win32') {
    assert.ok(event.runnerPriority >= constants.priority.PRIORITY_BELOW_NORMAL)
    assert.equal(event.priority, event.runnerPriority)
  }
}

test('native partitions run strictly in sequence with their actual compiler arguments and bounded environment', (t) => {
  const { result, events, initialPriority } = fixture(t).run()
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  if (process.platform === 'win32')
    assert.equal(initialPriority, constants.priority.PRIORITY_NORMAL)
  const projects = [
    'tsconfig/node.json',
    'tsconfig/node-tests.json',
    'tsconfig/web.json',
    'tsconfig/web-tests.json',
  ]
  assert.deepEqual(
    events.map(({ phase, project }) => [phase, project]),
    projects.flatMap((project) => [
      ['start', project],
      ['end', project],
    ])
  )
  for (const event of events.filter((event) => event.phase === 'start')) {
    assert.deepEqual(event.args, ['--project', event.project, '--pretty', 'false'])
    assert.equal(event.memory, '2GiB')
    assert.equal(event.cpus, '2')
    assert.equal(event.marker, 'runner-fixture')
    assertChildPriority(event)
  }
  assert.match(result.stdout, /typecheck 4 partitions ok/u)
})

test('JavaScript fallback selects only the requested group and gives the real child its V8 memory limit', (t) => {
  const { result, events } = fixture(t, { native: false }).run(['--group', 'web'])
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const starts = events.filter((event) => event.phase === 'start')
  assert.deepEqual(
    starts.map((event) => event.project),
    ['tsconfig/web.json', 'tsconfig/web-tests.json']
  )
  for (const event of starts) {
    assert.ok(event.execArgv.includes('--max-old-space-size=2048'))
    assert.equal(event.memory, 'fixture-original-memory')
    assert.equal(event.cpus, 'fixture-original-cpus')
    assertChildPriority(event)
  }
})

test('a compiler failure preserves its diagnostics and exit status and never launches later partitions', (t) => {
  const { result, events } = fixture(t).run([], { fail: 'tsconfig/node-tests.json' })
  assert.equal(result.status, 7, result.stdout + result.stderr)
  assert.match(result.stderr, /fixture compiler rejected tsconfig\/node-tests.json/u)
  assert.deepEqual(
    events.map(({ phase, project }) => [phase, project]),
    [
      ['start', 'tsconfig/node.json'],
      ['end', 'tsconfig/node.json'],
      ['start', 'tsconfig/node-tests.json'],
      ['end', 'tsconfig/node-tests.json'],
    ]
  )
  assert.doesNotMatch(result.stdout, /partitions ok/u)
})

test('Windows runners preserve an inherited lower priority rather than raising it to BelowNormal', {
  skip: process.platform !== 'win32',
}, (t) => {
  const { result, events, initialPriority } = fixture(t).run(['--partition', 'node'], {
    lowPriority: true,
  })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.equal(initialPriority, constants.priority.PRIORITY_LOW)
  const [event] = events
  assert.equal(event.runnerPriority, constants.priority.PRIORITY_LOW)
  assert.equal(event.priority, constants.priority.PRIORITY_LOW)
})

// 在独立进程内让子进程接口返回超时，验证真实 runner 的预算和短路行为。
test('a timed out partition stops scheduling and exits unsuccessfully', (t) => {
  const { root } = fixture(t)
  const timeoutProbe = join(root, 'timeout.cjs')
  writeFileSync(
    timeoutProbe,
    `
    const {mock}=require('node:test')
    const childProcess=require('node:child_process')
    const assert=require('node:assert/strict')
    const {syncBuiltinESMExports}=require('node:module')
    const launch=mock.method(childProcess,'spawnSync',(command,args,options)=>{
      assert.equal(options.timeout,45000)
      return { error:Object.assign(new Error('timeout'),{code:'ETIMEDOUT'}) }
    })
    syncBuiltinESMExports()
    process.on('exit',()=>assert.equal(launch.mock.callCount(),1))
  `
  )
  const result = spawnSync(
    process.execPath,
    ['--require', timeoutProbe, join(root, 'scripts/typecheck/runTypecheckPartitions.mjs')],
    { cwd: root, encoding: 'utf8', timeout: 5000 }
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /typecheck \[node\] stopped after 45s/u)
  assert.doesNotMatch(result.stderr, /AssertionError/u)
  assert.doesNotMatch(result.stdout, /node-tests|web/u)
})
