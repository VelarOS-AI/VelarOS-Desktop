import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '../../../..')
await mkdir(join(root, '.velaros/workspace'), { recursive: true })
const build = await mkdtemp(join(root, '.velaros/workspace/delivery-test-'))
after(() => rm(build, { recursive: true, force: true }))
const outfile = join(build, 'ChatStreamBridge.mjs')
const script = `
const result = await Bun.build({entrypoints:['src/main/platform/adapters/ipc/ChatStreamBridge.ts','src/agent-engines/main/chat/EngineHookEventBridge.ts'],target:'node',format:'esm',packages:'external',outdir:${JSON.stringify(build)},naming:'[name].mjs',plugins:[{name:'host-ports',setup(build){
 build.onResolve({filter: new RegExp('^@velaros/ipc$')}, () => ({path:process.cwd()+'/packages/ipc/src/channels.ts',external:false}));
 build.onResolve({filter: new RegExp('^@velaros/ipc/protocol$')}, () => ({path:process.cwd()+'/packages/ipc/src/protocol/index.ts',external:false}));
 build.onResolve({filter: /UserFacingError$/}, () => ({path:process.cwd()+'/src/shared/errors/UserFacingError.ts',external:false}));
 build.onResolve({filter: new RegExp('^@main/platform/')}, args => ({path:process.cwd()+'/src/main/platform/'+args.path.slice('@main/platform/'.length)+'.ts',external:false}));
 build.onResolve({filter: new RegExp('IpcTransport$')}, args => ({path:args.path,namespace:'host-test'}));
 build.onLoad({filter:/.*/,namespace:'host-test'}, () => ({loader:'js',contents:"export const typedIpc={renderer:{send:(_target,channel,payload)=>globalThis.__deliveryHost.send(channel,payload)}}"}));
}}]});if(!result.success){console.error(result.logs);process.exit(1)}
`
const bundled = spawnSync('bun', ['-e', script], { cwd: root, encoding: 'utf8' })
assert.equal(bundled.status, 0, bundled.stderr)
const { ChatStreamBridge } = await import(pathToFileURL(outfile).href)
const { withEngineHookEvents } = await import(
  pathToFileURL(join(build, 'EngineHookEventBridge.mjs')).href
)
const tick = () => new Promise((resolve) => setImmediate(resolve))
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
async function until(check) {
  for (let i = 0; i < 1000; i++) {
    if (check()) return
    await tick()
  }
  assert.fail('condition not reached')
}
function setup(start) {
  const writes = [],
    sent = [],
    failures = []
  const persist = (payload) => {
    const pending = deferred()
    writes.push({ pending, payload })
    return pending.promise
  }
  globalThis.__deliveryHost = {
    start: () => start,
    recordEvent: (sourceSessionId, event) => persist({ sourceSessionId, event }),
    recordDelta: (sourceSessionId, text) => persist({ sourceSessionId, text }),
    send: (channel, payload) => sent.push({ channel, payload }),
  }
  const bridge = new ChatStreamBridge({
    sourceSessionId: 'session',
    window: { id: 1, isDestroyed: () => false, webContents: { isDestroyed: () => false } },
    onRecoveryFailure: (error) => failures.push(error),
    recovery: globalThis.__deliveryHost,
  })
  return { bridge, writes, sent, failures }
}

test('Bridge holds initialization, keeps write batching and sends only ordered durable receipts', async () => {
  const ready = deferred()
  const f = setup(ready.promise)
  f.bridge.handleEvent({ type: 'notice', kind: 'first', payload: {} })
  f.bridge.handleEvent({ type: 'notice', kind: 'second', payload: {} })
  let flushed = false
  const flush = f.bridge.flush().then(() => {
    flushed = true
  })
  await tick()
  assert.equal(f.writes.length, 0)
  ready.resolve(0)
  await until(() => f.writes.length === 2)
  f.writes[1].pending.resolve({ ...f.writes[1].payload, sequence: 2 })
  await tick()
  assert.equal(f.sent.length, 0)
  assert.equal(flushed, false)
  f.writes[0].pending.resolve({ ...f.writes[0].payload, sequence: 1 })
  await flush
  assert.deepEqual(
    f.sent.map((item) => item.payload.sequence),
    [1, 2]
  )
  assert.equal(f.failures.length, 0)
})

test('Bridge rejects the barrier and suppresses terminal delivery after a write failure', async () => {
  const f = setup(Promise.resolve(0))
  const error = Error('disk failed')
  f.bridge.handleEvent({ type: 'notice', kind: 'body', payload: {} })
  f.bridge.handleExecutionState({ kind: 'done' })
  const flush = assert.rejects(f.bridge.flush(), (value) => value === error)
  await until(() => f.writes.length >= 2)
  f.writes[0].pending.reject(error)
  for (const [index, write] of f.writes.entries())
    if (index) write.pending.resolve({ ...write.payload, sequence: index + 1 })
  await flush
  await tick()
  assert.deepEqual(f.failures, [error])
  assert(f.sent.every((item) => item.payload.event?.type === 'error'))
  assert.equal(f.sent.length, 1)
})

test('Bridge initialization failure cannot begin event persistence', async () => {
  const f = setup(Promise.reject(new Error('initialization failed')))
  f.bridge.handleEvent({ type: 'notice', kind: 'body', payload: {} })
  await assert.rejects(f.bridge.flush())
  await tick()
  assert.equal(f.writes.length, 0)
  assert.equal(f.failures.length, 1)
})

test('Hook decorator forwards the actual delivery barrier and its rejection', async () => {
  const f = setup(Promise.resolve(0))
  const hookEvents = []
  const bridge = withEngineHookEvents(
    f.bridge,
    'session',
    { recordEvent: (event) => hookEvents.push(event) },
    'velar'
  )
  bridge.handleExecutionState({ kind: 'done' })
  let flushed = false
  const flush = bridge.flush().then(() => {
    flushed = true
  })
  await until(() => f.writes.length > 0)
  assert.equal(flushed, false)
  assert.equal(hookEvents.length, 1)
  for (const [index, write] of f.writes.entries())
    write.pending.resolve({ ...write.payload, sequence: index + 1 })
  await flush
  const failed = withEngineHookEvents(
    {
      handleEvent() {},
      handleExecutionState() {},
      async flush() {
        throw Error('flush failed')
      },
    },
    'session',
    { recordEvent() {} }
  )
  await assert.rejects(failed.flush(), /flush failed/)
})
