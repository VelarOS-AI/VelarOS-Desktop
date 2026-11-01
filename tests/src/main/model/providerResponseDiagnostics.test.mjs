import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const require = createRequire(path.join(root, 'package.json'))
const { createOpenAI } = await import(pathToFileURL(require.resolve('@ai-sdk/openai')).href)
let temporary
let createDriver
const secret = 'sk-diagnostics-secret-never-echo'
const request = {
  instructions: 'fixture',
  materials: [],
  compiledPrompt: 'fixture',
  response: { type: 'text' },
  mode: 'work',
  outputTokens: 100,
}

before(async () => {
  temporary = await mkdtemp(path.join(tmpdir(), 'velaros-model-diagnostics-'))
  const snapshot = JSON.parse(
    await readFile(path.join(root, 'resources/runtime-snapshot.json'), 'utf8')
  )
  const entry = snapshot.packages.find((item) => item.name === '@velaros-ai/model')
  assert.equal(entry.version, '0.10.3', 'review the patch when upgrading model')
  execFileSync(
    'tar',
    [
      '-xf',
      path.join(root, 'build/runtime-packages', entry.sha256, entry.fileName),
      '-C',
      temporary,
    ],
    { timeout: 10000, stdio: 'pipe' }
  )
  const packageRoot = path.join(temporary, 'package')
  execFileSync(
    'git',
    ['apply', '--check', path.join(root, 'patches/@velaros-ai%2Fmodel@0.10.3.patch')],
    { cwd: packageRoot, timeout: 10000, stdio: 'pipe' }
  )
  execFileSync('git', ['apply', path.join(root, 'patches/@velaros-ai%2Fmodel@0.10.3.patch')], {
    cwd: packageRoot,
    timeout: 10000,
    stdio: 'pipe',
  })
  await symlink(
    path.join(root, 'node_modules'),
    path.join(temporary, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'))
  const module = await import(
    pathToFileURL(path.join(packageRoot, manifest.exports['.'].import)).href
  )
  createDriver = module.createAiSdkModelDriver
})

after(async () => {
  if (temporary) await rm(temporary, { recursive: true, force: true })
})

async function run(finishReason, protocol = 'chat', empty = false) {
  let calls = 0
  const events =
    protocol === 'chat'
      ? [
          {
            id: 'fixture',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'fixture',
            choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
          },
        ]
      : [
          {
            type: 'response.incomplete',
            response: {
              id: 'resp_fixture',
              created_at: 1,
              model: 'fixture',
              status: 'incomplete',
              output: [],
              incomplete_details: { reason: finishReason },
              usage: { input_tokens: 1, output_tokens: 0 },
            },
          },
        ]
  const provider = createOpenAI({
    apiKey: secret,
    baseURL: `https://fixture.invalid/v1?token=${secret}`,
    fetch: async () => {
      calls++
      return new Response(
        `${(empty ? [] : events).map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`,
        { headers: { 'content-type': 'text/event-stream' } }
      )
    },
  })
  const driver = createDriver({
    id: `fixture/${secret}`,
    model: protocol === 'chat' ? provider.chat('fixture') : provider.responses('fixture'),
    limits: { contextTokens: 10000, inputTokens: 9000, outputTokens: 100 },
  })
  const deltas = await Array.fromAsync(driver.stream(request, new AbortController().signal))
  assert.equal(calls, 1)
  return deltas
}

function rejected(deltas) {
  assert.equal(
    deltas.some((delta) => delta.type === 'finish'),
    false
  )
  const error = deltas.find((delta) => delta.type === 'error')
  assert.ok(error)
  assert.equal(error.code, 'provider')
  assert.equal(error.retryAfterMs, undefined)
  assert.ok(error.message.length < 400)
  assert.equal(JSON.stringify(deltas).includes(secret), false)
  return error.message
}

test('real Chat SDK unknown finish stays rejected with bounded visible diagnostics', async () => {
  const message = rejected(await run('vendor_unknown'))
  assert.match(message, /供应商响应未成功结束：other/)
  assert.match(
    message,
    /finish=other; raw=unrecognized; terminal=missing; protocol=other; text=false; tools=false; usage=false/
  )
})

test('credential and retry keywords in raw reason cannot leak or enable retries', async () => {
  for (const reason of [
    secret,
    `Bearer ${secret} timeout service unavailable`,
    'x'.repeat(10000),
  ]) {
    const message = rejected(await run(reason))
    assert.match(message, /raw=unrecognized/)
    assert.doesNotMatch(message, /Bearer|timeout|service unavailable|https:/)
  }
})

test('real Responses SDK unknown incomplete reason reports terminal without retry', async () => {
  const message = rejected(await run(secret, 'responses'))
  assert.match(
    message,
    /finish=other; raw=unrecognized; terminal=response.incomplete; protocol=responses/
  )
})

test('recognized stop and length keep existing success semantics; filter stays rejected', async () => {
  for (const reason of ['stop', 'length']) {
    const deltas = await run(reason)
    assert.equal(
      deltas.some((delta) => delta.type === 'error'),
      false
    )
    assert.ok(deltas.some((delta) => delta.type === 'finish' && delta.reason === reason))
  }
  assert.match(rejected(await run('content_filter')), /finish=content-filter; raw=content_filter/)
})

test('missing chat finish reason remains a non-retryable rejection', async () => {
  assert.match(rejected(await run(null)), /finish=other; raw=missing; terminal=missing/)
})

test('Responses EOF still uses existing interruption retry classification', async () => {
  const deltas = await run(null, 'responses', true)
  assert.equal(
    deltas.some((delta) => delta.type === 'finish'),
    false
  )
  const error = deltas.find((delta) => delta.type === 'error')
  assert.ok(error)
  assert.match(error.message, /未收到 Responses 终端事件/)
  assert.ok(Number.isFinite(error.retryAfterMs))
  assert.equal(JSON.stringify(deltas).includes(secret), false)
})
