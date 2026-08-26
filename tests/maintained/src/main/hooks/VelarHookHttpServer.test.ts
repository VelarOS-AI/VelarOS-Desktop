import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { after, before, describe, test } from 'node:test'

import { VelarHookHttpServer } from '../../../../../src/main/hooks/VelarHookHttpServer'

const Token = 'test-hook-token'

const runtime = {
  listEvents: () => [],
  subscribe: () => () => {},
} as unknown as ConstructorParameters<typeof VelarHookHttpServer>[0]['runtime']

const gateway = {
  execute: async () => ({ ok: true }),
} as unknown as ConstructorParameters<typeof VelarHookHttpServer>[0]['gateway']

const sessionAccess = { createLease: () => ({ assertCurrent: () => {} }) }

const server = new VelarHookHttpServer({ runtime, gateway, token: Token, sessionAccess })
let port = 0

/** 用裸 socket 发请求：fetch 不允许伪造 Host 头，而 Host 校验正是这里要覆盖的点。 */
function requestStatus(headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      const lines = Object.entries(headers).map(([key, value]) => `${key}: ${value}`)
      socket.write(
        `GET /v1/hooks/health HTTP/1.1\r\n${lines.join('\r\n')}\r\nConnection: close\r\n\r\n`
      )
    })
    let raw = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      raw += chunk
    })
    socket.on('error', reject)
    socket.on('close', () => {
      const status = Number(raw.split(' ')[1])
      if (Number.isFinite(status)) resolve(status)
      else reject(new Error(`unexpected response: ${raw.slice(0, 80)}`))
    })
  })
}

void describe('velar hook http server request gates', () => {
  void before(async () => {
    port = (await server.start()).port
  })

  void after(async () => {
    await server.stop()
  })

  void test('health requires a token', async () => {
    assert.equal(await requestStatus({ Host: `127.0.0.1:${port}` }), 401)
    assert.equal(
      await requestStatus({ Host: `127.0.0.1:${port}`, Authorization: 'Bearer wrong' }),
      401
    )
    assert.equal(
      await requestStatus({ Host: `127.0.0.1:${port}`, Authorization: `Bearer ${Token}` }),
      200
    )
    assert.equal(
      await requestStatus({ Host: `localhost:${port}`, 'x-velar-hook-token': Token }),
      200
    )
  })

  void test('rejects rebound hosts and browser-issued requests', async () => {
    assert.equal(
      await requestStatus({ Host: `evil.example.com:${port}`, Authorization: `Bearer ${Token}` }),
      403
    )
    // 缺 Host 的 HTTP/1.1 请求被 Node 的解析器直接判 400，同样到不了业务分支。
    assert.ok([400, 403].includes(await requestStatus({ Authorization: `Bearer ${Token}` })))
    assert.equal(
      await requestStatus({
        Host: `127.0.0.1:${port}`,
        Origin: 'https://evil.example.com',
        Authorization: `Bearer ${Token}`,
      }),
      403
    )
    assert.equal(
      await requestStatus({
        Host: `127.0.0.1:${port}`,
        'Sec-Fetch-Site': 'same-origin',
        Authorization: `Bearer ${Token}`,
      }),
      403
    )
  })
})
