import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { resolve } from 'node:path'

import { createRunId, findProjectRoot, toRepoPath, writeJsonFile } from '../quality/common.mjs'

const ServerKind = 'velaros.selfIterationTaskGatewayServer'
const DefaultHost = '127.0.0.1'
const DefaultPort = 8787
const MaxBodyBytes = 1024 * 1024

const RouteSummary = [
  { method: 'GET', path: '/health', summary: 'Return server health and route metadata.' },
  { method: 'GET', path: '/schema', summary: 'Return the self-iteration task schema bundle.' },
  { method: 'POST', path: '/tasks/dispatch', summary: 'Build the internal AI runner dispatch prompt.' },
  { method: 'POST', path: '/tasks/plan', summary: 'Build a task gateway plan from a JSON request or template.' },
  { method: 'POST', path: '/tasks/run', summary: 'Record and verify a task from a JSON request or template.' },
  { method: 'GET', path: '/tasks/latest', summary: 'Return the latest task status envelope.' },
  { method: 'GET', path: '/tasks/:taskId', summary: 'Return a specific task status envelope.' },
]

function parseArgs(argv) {
  const options = {
    host: DefaultHost,
    port: DefaultPort,
    smoke: false,
    help: false,
  }

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--smoke') {
      options.smoke = true
    } else if (arg === '--host') {
      options.host = argv[++index]
    } else if (arg.startsWith('--host=')) {
      options.host = arg.slice('--host='.length)
    } else if (arg === '--port') {
      options.port = Number(argv[++index])
    } else if (arg.startsWith('--port=')) {
      options.port = Number(arg.slice('--port='.length))
    } else {
      throw new Error(`Unknown self-iteration task-server argument: ${arg}`)
    }
  }

  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error('--port must be an integer between 1 and 65535.')
  }

  if (!options.host) {
    throw new Error('--host must be a non-empty host.')
  }

  return options
}

function printHelp() {
  console.info('Usage:')
  console.info('  node scripts/self-iteration/task-server.mjs [--host 127.0.0.1] [--port 8787]')
  console.info('  node scripts/self-iteration/task-server.mjs --smoke')
  console.info('')
  console.info('Routes:')
  for (const route of RouteSummary) {
    console.info(`  ${route.method.padEnd(4)} ${route.path.padEnd(14)} ${route.summary}`)
  }
}

function jsonResponse(res, statusCode, body) {
  const payload = `${JSON.stringify(body, null, 2)}\n`
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(payload)
}

function methodNotAllowed(res, allowedMethods) {
  res.writeHead(405, {
    allow: allowedMethods.join(', '),
    'content-type': 'application/json; charset=utf-8',
  })
  res.end(
    `${JSON.stringify(
      {
        ok: false,
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: `Expected ${allowedMethods.join(' or ')}.`,
        },
      },
      null,
      2
    )}\n`
  )
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0
    const chunks = []

    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MaxBodyBytes) {
        rejectBody(new Error('JSON body exceeds 1 MiB.'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8').trim()
        resolveBody(raw ? JSON.parse(raw) : {})
      } catch (error) {
        rejectBody(error)
      }
    })

    req.on('error', rejectBody)
  })
}

function runNodeScript(rootDir, args) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, args, {
      cwd: rootDir,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''

    child.stdout.setEncoding('utf-8')
    child.stderr.setEncoding('utf-8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', rejectRun)
    child.on('close', (code) => {
      if (code === 0) {
        resolveRun(stdout)
        return
      }

      rejectRun(
        new Error(
          [
            `Command failed (${code}): ${process.execPath} ${args.join(' ')}`,
            stderr.trim(),
            stdout.trim(),
          ]
            .filter(Boolean)
            .join('\n')
        )
      )
    })
  })
}

function parseChildJson(stdout) {
  try {
    return JSON.parse(stdout)
  } catch (error) {
    throw new Error(`Child command did not return JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function writeInboxPayload(rootDir, payload) {
  const inboxId = createRunId('self-task-inbox')
  const inboxPath = resolve(rootDir, '.velaros/self-iteration/inbox', `${inboxId}.json`)
  writeJsonFile(inboxPath, payload)
  return {
    inboxId,
    path: inboxPath,
    repoPath: toRepoPath(rootDir, inboxPath),
  }
}

async function runTaskGateway(rootDir, command, input) {
  const inbox = writeInboxPayload(rootDir, input)
  const stdout = await runNodeScript(rootDir, [
    'scripts/self-iteration/task-gateway.mjs',
    command,
    '--file',
    inbox.repoPath,
    '--json',
  ])

  return {
    inbox,
    payload: parseChildJson(stdout),
  }
}

async function readTaskStatus(rootDir, taskId = null) {
  const args = ['scripts/self-iteration/task-gateway.mjs', 'status', '--full', '--json']
  if (taskId) {
    args.push('--task-id', taskId)
  }

  return parseChildJson(await runNodeScript(rootDir, args))
}

async function readSchemaBundle(rootDir) {
  return parseChildJson(
    await runNodeScript(rootDir, ['scripts/self-iteration/task-schema.mjs', '--type', 'bundle'])
  )
}

function buildHealth(rootDir) {
  return {
    ok: true,
    kind: ServerKind,
    schemaVersion: 1,
    rootDir,
    defaultHost: DefaultHost,
    routes: RouteSummary,
    notes: [
      'Bind this server to 127.0.0.1 unless you intentionally place it behind an authenticated local proxy.',
      'The current HTTP gateway records, plans, verifies, reports, and prepares dispatches; edit, repair, and full-loop execution must happen through the VelarOS app IPC runner.',
      'Task result payloads include evaluation, runner.sessionId, ledgerSnapshotRequest, and abortRunRequest so external AI can classify, correlate, and safely stop app IPC runs.',
    ],
  }
}

function matchTaskId(pathname) {
  const match = pathname.match(/^\/tasks\/([^/]+)$/)
  return match?.[1] ?? null
}

async function handleRequest(rootDir, req, res) {
  const url = new URL(req.url ?? '/', `http://${DefaultHost}`)
  const pathname = url.pathname

  if (pathname === '/health') {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET'])
    jsonResponse(res, 200, buildHealth(rootDir))
    return
  }

  if (pathname === '/schema') {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET'])
    jsonResponse(res, 200, await readSchemaBundle(rootDir))
    return
  }

  if (pathname === '/tasks/plan') {
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST'])
    const body = await readJsonBody(req)
    const result = await runTaskGateway(rootDir, 'plan', body)
    jsonResponse(res, 200, {
      ok: true,
      inbox: {
        id: result.inbox.inboxId,
        path: result.inbox.repoPath,
      },
      plan: result.payload,
    })
    return
  }

  if (pathname === '/tasks/dispatch') {
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST'])
    const body = await readJsonBody(req)
    const result = await runTaskGateway(rootDir, 'dispatch', body)
    jsonResponse(res, 200, {
      ok: true,
      inbox: {
        id: result.inbox.inboxId,
        path: result.inbox.repoPath,
      },
      dispatch: result.payload,
    })
    return
  }

  if (pathname === '/tasks/run') {
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST'])
    const body = await readJsonBody(req)
    const result = await runTaskGateway(rootDir, 'run', body)
    jsonResponse(res, 200, {
      ok: true,
      inbox: {
        id: result.inbox.inboxId,
        path: result.inbox.repoPath,
      },
      result: result.payload,
    })
    return
  }

  if (pathname === '/tasks/latest') {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET'])
    const status = await readTaskStatus(rootDir)
    jsonResponse(res, 200, {
      ok: true,
      status,
      result: status.result,
    })
    return
  }

  const taskId = matchTaskId(pathname)
  if (taskId) {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET'])
    const status = await readTaskStatus(rootDir, decodeURIComponent(taskId))
    jsonResponse(res, 200, {
      ok: true,
      status,
      result: status.result,
    })
    return
  }

  jsonResponse(res, 404, {
    ok: false,
    error: {
      code: 'NOT_FOUND',
      message: `Unknown route: ${req.method} ${pathname}`,
    },
  })
}

async function startServer(options) {
  const rootDir = findProjectRoot()
  const server = createServer((req, res) => {
    void handleRequest(rootDir, req, res).catch((error) => {
      jsonResponse(res, 500, {
        ok: false,
        error: {
          code: 'SELF_ITERATION_TASK_SERVER_ERROR',
          message: error instanceof Error ? error.message : String(error),
        },
      })
    })
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(options.port, options.host, resolveListen)
  })

  console.info(`Self-iteration task gateway server listening at http://${options.host}:${options.port}`)
  console.info('Use GET /health to inspect the route contract.')
}

const options = parseArgs(process.argv.slice(2))

if (options.help) {
  printHelp()
  process.exit(0)
}

if (options.smoke) {
  console.info(JSON.stringify(buildHealth(findProjectRoot()), null, 2))
} else {
  await startServer(options)
}
