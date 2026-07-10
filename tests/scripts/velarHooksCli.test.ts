import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

const servers = new Set<ReturnType<typeof createServer>>()

afterEach(async () => {
  await Promise.all(
    [...servers].map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        })
    )
  )
  servers.clear()
})

async function runCli(args: string[]): Promise<{
  exitCode: number
  stderr: string
  stdout: string
  requests: Array<Record<string, unknown>>
}> {
  const requests: Array<Record<string, unknown>> = []
  const server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => {
      body += chunk
    })
    request.on('end', () => {
      const command = JSON.parse(body) as Record<string, unknown>
      requests.push(command)
      const data =
        command.kind === 'list_sessions'
          ? {
              folderCount: 1,
              folders: [
                {
                  folderId: 'workbench-folder',
                  activeMemberSessionId: 'workbench-member',
                  surface: 'workbench',
                  projectRoot: '/workspace/project',
                  members: [],
                },
              ],
            }
          : { receivedSessionId: command.sessionId }
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify({
          ok: true,
          commandId: 'test-command',
          kind: command.kind,
          status: 'completed',
          data,
        })
      )
    })
  })
  servers.add(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo

  const child = spawn('node', [join(process.cwd(), 'scripts/tools/velar-hooks.mjs'), ...args], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      VELAR_HOOKS_URL: `http://127.0.0.1:${address.port}`,
      VELAR_HOOKS_TOKEN: 'test-token',
    },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    stdout += chunk
  })
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  const exitCode = await new Promise<number>((resolve) => {
    child.once('close', (code) => resolve(code ?? 1))
  })

  return { exitCode, stderr, stdout, requests }
}

describe('Velar hooks Workbench CLI', () => {
  test('resolves a project root before invoking an existing session operation', async () => {
    const result = await runCli([
      'workbench',
      'runtime',
      '--project-root',
      '/workspace/project',
    ])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.requests).toHaveLength(2)
    expect(result.requests[0]).toMatchObject({
      kind: 'list_sessions',
      surface: 'workbench',
      projectRoot: '/workspace/project',
    })
    expect(result.requests[1]).toMatchObject({
      kind: 'get_runtime_status',
      sessionId: 'workbench-member',
    })
  })

  test('starts a Workbench session without a discovery round trip', async () => {
    const result = await runCli([
      'workbench',
      'start',
      '--project-root',
      '/workspace/project',
      'run smoke test',
    ])

    expect(result.exitCode).toBe(0)
    expect(result.requests).toHaveLength(1)
    expect(result.requests[0]).toMatchObject({
      kind: 'start_workbench_session',
      projectRoot: '/workspace/project',
      message: 'run smoke test',
    })
  })
})
