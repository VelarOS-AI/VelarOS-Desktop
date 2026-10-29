import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

function runCli(mock, args = ['ping']) {
  const preload = `data:text/javascript;base64,${Buffer.from(mock).toString('base64')}`
  return spawnSync(
    process.execPath,
    ['--import', preload, 'scripts/tools/velar-hooks.mjs', ...args],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      env: {
        ...process.env,
        VELAR_HOOKS_URL: 'http://127.0.0.1:48741',
        VELAR_HOOKS_TOKEN: 'transport-test',
      },
    }
  )
}

for (const code of ['EADDRINUSE', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']) {
  test(`connection failure preserves ${code} without claiming login is required`, () => {
    const result = runCli(
      `globalThis.fetch = async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('private request content'), { code: '${code}' }) }) }`
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp(code))
    assert.doesNotMatch(result.stderr, /登录|private request content|transport-test/)
  })
}

test('stream connection failure uses the same transport diagnosis', () => {
  const result = runCli(
    "globalThis.fetch = async () => { throw new TypeError('fetch failed', { cause: { code: 'EADDRINUSE' } }) }",
    ['stream', '--session', 'transport-test']
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /EADDRINUSE/)
  assert.doesNotMatch(result.stderr, /登录/)
})

test('server authentication rejection still requests login', () => {
  const result = runCli(
    "globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 'LOGIN_REQUIRED' } }), { status: 423 })"
  )
  assert.equal(result.status, 1)
  assert.match(result.stderr, /请先登录 VelarOS/)
  assert.doesNotMatch(result.stderr, /连接失败/)
})
