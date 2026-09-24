// 用途：管理真实题所需的隔离服务、进程、调度夹具和脚本化用户动作，并在单题结束时定向清扫。
import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

import { type VelarHooksClient } from '@velaros-ai/agent-lab/drivers'
import type {
  JourneySetup,
  JsonObject,
  JsonValue,
  SessionHandle,
} from '@velaros-ai/agent-lab/protocol'
import { Database } from 'bun:sqlite'

import { storagePathService } from '../../../main/platform/bootstrap/assembly/SharedResources'

import { getDesktopCorpusTaskDefinition } from './index'

interface CorpusRuntimeState {
  readonly root: string
  readonly taskId: string
  readonly parameters: Readonly<Record<string, unknown>>
  readonly children: ChildProcess[]
  readonly recoveredChildPids: number[]
  readonly scheduledTaskIds: string[]
  readonly scriptedInputs: string[]
  readonly scriptedConfirmations: ScriptedConfirmation[]
  readonly browserState: Record<string, string>
  imageAttachment: JsonObject | null
  server: Server | null
  fixtureUrl: string | null
  fixturePort: number | null
  browserWorkspaceRoot: string | null
}

interface CorpusRuntimeManifest {
  readonly taskId: string
  readonly httpServer: { readonly port: number; readonly url: string } | null
  readonly scheduledTaskIds: string[]
  readonly childPids: number[]
  readonly browserWorkspaceRoot: string | null
}

interface ScriptedConfirmation {
  readonly cardId: string
  readonly values: Record<string, string | number | boolean | string[]>
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function records(value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> {
  return Array.isArray(value)
    ? value.filter((entry): entry is Readonly<Record<string, unknown>> => record(entry) !== null)
    : []
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function scriptedConfirmations(value: unknown): ScriptedConfirmation[] {
  return records(value).flatMap((item) => {
    const cardId = typeof item.cardId === 'string' ? item.cardId.trim() : ''
    const rawValues = record(item.values)
    if (!cardId || !rawValues) return []
    const values = Object.fromEntries(
      Object.entries(rawValues).filter(
        (entry): entry is [string, string | number | boolean | string[]] => {
          const candidate = entry[1]
          return (
            typeof candidate === 'string' ||
            typeof candidate === 'number' ||
            typeof candidate === 'boolean' ||
            (Array.isArray(candidate) && candidate.every((element) => typeof element === 'string'))
          )
        }
      )
    )
    return [{ cardId, values }]
  })
}

function dataRecord(response: { readonly data?: JsonValue }): Record<string, unknown> | null {
  return record(response.data)
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function escapeHtmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function savedFormValues(value: string | undefined): Set<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  )
}

function hydrateFixtureFormValues(page: string, state: CorpusRuntimeState): string {
  const withSelects = page.replace(
    /<select\b([^>]*)>([\s\S]*?)<\/select>/giu,
    (select, attributes: string, options: string) => {
      const name = /\bname\s*=\s*(["'])([^"']+)\1/iu.exec(attributes)?.[2]
      const savedValue = name ? state.browserState[name] : undefined
      if (savedValue === undefined) return select
      const values = savedFormValues(savedValue)
      const hydratedOptions = options.replace(
        /<option\b([^>]*)>([\s\S]*?)<\/option>/giu,
        (option, optionAttributes: string, label: string) => {
          const explicitValue = /\bvalue\s*=\s*(["'])([^"']*)\1/iu.exec(optionAttributes)?.[2]
          const value = (explicitValue ?? label.replace(/<[^>]+>/gu, '')).trim()
          const cleanAttributes = optionAttributes.replace(
            /\sselected(?:\s*=\s*(["'])selected\1)?/giu,
            ''
          )
          return `<option${cleanAttributes}${values.has(value) ? ' selected' : ''}>${label}</option>`
        }
      )
      return `<select${attributes}>${hydratedOptions}</select>`
    }
  )
  const withTextareas = withSelects.replace(
    /<textarea\b([^>]*)>[\s\S]*?<\/textarea>/giu,
    (textarea, attributes: string) => {
      const name = /\bname\s*=\s*(["'])([^"']+)\1/iu.exec(attributes)?.[2]
      const savedValue = name ? state.browserState[name] : undefined
      return savedValue === undefined
        ? textarea
        : `<textarea${attributes}>${escapeHtmlText(savedValue)}</textarea>`
    }
  )

  return withTextareas.replace(/<input\b[^>]*>/giu, (input) => {
    const name = /\bname\s*=\s*(["'])([^"']+)\1/iu.exec(input)?.[2]
    const savedValue = name ? state.browserState[name] : undefined
    if (savedValue === undefined) return input
    const type = /\btype\s*=\s*(["'])([^"']+)\1/iu.exec(input)?.[2]?.toLowerCase() ?? 'text'
    if (type === 'file') return input
    if (type === 'checkbox' || type === 'radio') {
      const inputValue = /\bvalue\s*=\s*(["'])([^"']*)\1/iu.exec(input)?.[2] ?? 'on'
      const cleanInput = input.replace(/\schecked(?:\s*=\s*(["'])checked\1)?/giu, '')
      return savedFormValues(savedValue).has(inputValue)
        ? cleanInput.replace(/\s*\/?>(?=$)/u, (ending) => ` checked${ending}`)
        : cleanInput
    }
    const value = `value="${escapeHtmlAttribute(savedValue)}"`
    return /\bvalue\s*=\s*(["'])[^"']*\1/iu.test(input)
      ? input.replace(/\bvalue\s*=\s*(["'])[^"']*\1/iu, value)
      : input.replace(/\s*\/?>$/u, (ending) => ` ${value}${ending.includes('/') ? '/>' : '>'}`)
  })
}

function appendBeforeBody(page: string, content: string): string {
  return page.includes('</body>')
    ? page.replace('</body>', `${content}</body>`)
    : `${page}${content}`
}

function savedBrowserStateSummary(state: CorpusRuntimeState): string {
  const entries = Object.entries(state.browserState)
  if (entries.length === 0) return ''
  const rows = entries
    .map(
      ([key, value]) =>
        `<div><dt>${escapeHtmlAttribute(key)}</dt><dd>${escapeHtmlAttribute(value)}</dd></div>`
    )
    .join('')
  return `<section aria-label="Current saved state"><h2>Current saved state</h2><dl>${rows}</dl></section>`
}

function fixturePage(path: string, state: CorpusRuntimeState, saved: boolean): string {
  const pages = record(state.parameters.browserPages)
  const page = pages?.[path]
  if (typeof page === 'string') {
    const hydrated = hydrateFixtureFormValues(page, state)
    const notice = saved
      ? '<p role="status">Saved. The page below shows the current stored values.</p>'
      : ''
    return appendBeforeBody(hydrated, `${notice}${savedBrowserStateSummary(state)}`)
  }
  if (path === '/done' && pages)
    return '<h1>Action recorded</h1><p>The deterministic fixture saved the submitted state.</p>'
  if (path === '/status')
    return '<h1>Service status: degraded</h1><dl><dt>Last event</dt><dd>2026-08-03T20:15:00Z</dd><dt>Affected component</dt><dd>Search API</dd></dl>'
  if (path === '/release') return '<h1>VelarOS Desktop 0.1.24</h1><p>SHA-256: abc123def456</p>'
  if (path === '/downloads')
    return '<h1>Downloads</h1><p>Current version: 0.1.24</p><p>Checksum: abc123def456</p>'
  return '<h1>Agent Lab fixture</h1><p>Deterministic local public-information site.</p>'
}

async function persistBrowserState(state: CorpusRuntimeState): Promise<void> {
  await writeFile(
    join(state.root, '.agent-lab-browser-state.json'),
    `${JSON.stringify(state.browserState, null, 2)}\n`,
    'utf8'
  )
}

async function requestBody(request: import('node:http').IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function multipartEntries(body: Buffer, boundary: string): Array<[string, string]> {
  const entries: Array<[string, string]> = []
  const marker = `--${boundary}`
  for (const rawPart of body.toString('latin1').split(marker)) {
    const part = rawPart.replace(/^\r\n/u, '').replace(/\r\n--?\r?\n?$/u, '')
    if (!part.trim()) continue
    const separator = part.indexOf('\r\n\r\n')
    if (separator < 0) continue
    const headers = part.slice(0, separator)
    const name = /\bname="([^"]+)"/iu.exec(headers)?.[1]
    if (!name) continue
    const filename = /\bfilename="([^"]*)"/iu.exec(headers)?.[1]
    const content = part.slice(separator + 4).replace(/\r\n$/u, '')
    if (filename !== undefined) {
      entries.push([name, basename(filename)])
      entries.push([`${name}_size`, String(Buffer.byteLength(content, 'latin1'))])
    } else {
      entries.push([name, Buffer.from(content, 'latin1').toString('utf8')])
    }
  }
  return entries
}

async function submittedFormEntries(
  request: import('node:http').IncomingMessage
): Promise<Array<[string, string]>> {
  const body = await requestBody(request)
  const contentType = request.headers['content-type'] ?? ''
  const boundary = /\bboundary=(?:"([^"]+)"|([^;\s]+))/iu.exec(contentType)
  if (contentType.toLowerCase().startsWith('multipart/form-data') && boundary)
    return multipartEntries(body, boundary[1] ?? boundary[2] ?? '')
  return [...new URLSearchParams(body.toString('utf8'))]
}

function fixtureAsset(
  path: string,
  state: CorpusRuntimeState
): Nullable<{ body: Buffer; contentType: string; filename: Nullable<string> }> {
  const asset = record(record(state.parameters.browserAssets)?.[path])
  if (!asset) return null
  const body =
    typeof asset.contentBase64 === 'string'
      ? Buffer.from(asset.contentBase64, 'base64')
      : typeof asset.content === 'string'
        ? Buffer.from(asset.content, 'utf8')
        : null
  if (!body) return null
  return {
    body,
    contentType:
      typeof asset.contentType === 'string' ? asset.contentType : 'application/octet-stream',
    filename: typeof asset.filename === 'string' ? asset.filename : null,
  }
}

async function handleFixtureRequest(
  state: CorpusRuntimeState,
  request: import('node:http').IncomingMessage,
  response: import('node:http').ServerResponse
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const path = url.pathname
  if (request.method === 'POST' && path === '/api/action') {
    const grouped = new Map<string, string[]>()
    for (const [key, value] of await submittedFormEntries(request)) {
      const values = grouped.get(key) ?? []
      values.push(value)
      grouped.set(key, values)
    }
    for (const [key, values] of grouped) state.browserState[key] = values.join(',')
    await persistBrowserState(state)
    response.statusCode = 303
    const pages = record(state.parameters.browserPages)
    const refererPath = request.headers.referer
      ? new URL(request.headers.referer, 'http://127.0.0.1').pathname
      : null
    const returnPath =
      refererPath && typeof pages?.[refererPath] === 'string' ? refererPath : '/done'
    response.setHeader('location', `${returnPath}?saved=1`)
    response.end()
    return
  }
  const asset = fixtureAsset(path, state)
  if (asset) {
    response.statusCode = 200
    response.setHeader('content-type', asset.contentType)
    response.setHeader('content-length', String(asset.body.length))
    if (asset.filename) {
      response.setHeader('content-disposition', `attachment; filename="${asset.filename}"`)
    }
    response.end(asset.body)
    return
  }
  if (path === '/dashboard.png') {
    const image = await readFile(join(state.root, 'input/dashboard.png'))
    response.statusCode = 200
    response.setHeader('content-type', 'image/png')
    response.end(image)
    return
  }
  response.statusCode = 200
  response.setHeader('content-type', 'text/html; charset=utf-8')
  response.end(fixturePage(path, state, url.searchParams.get('saved') === '1'))
}

async function listenFixtureServer(state: CorpusRuntimeState, preferredPort = 0): Promise<void> {
  const server = createServer((request, response) => {
    handleFixtureRequest(state, request, response).catch((error) => {
      response.statusCode = 500
      response.setHeader('content-type', 'text/plain; charset=utf-8')
      response.end(error instanceof Error ? error.message : String(error))
    })
  })
  await new Promise<void>((done, reject) => {
    server.once('error', reject)
    server.listen(preferredPort, '127.0.0.1', () => done())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Fixture server has no TCP address')
  state.server = server
  state.fixturePort = address.port
  state.fixtureUrl = `http://127.0.0.1:${address.port}`
}

function safeOwnedPath(root: string, requestedPath: string): string {
  const target = resolve(root, requestedPath)
  const relation = relative(resolve(root), target)
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error(`Browser fixture path escapes its workspace: ${requestedPath}`)
  }
  return target
}

async function seedBrowserWorkspaceFiles(state: CorpusRuntimeState): Promise<void> {
  if (!state.fixtureUrl) return
  const workspaceRoot = storagePathService.getBrowserSiteWorkspaceDir(state.fixtureUrl)
  state.browserWorkspaceRoot = workspaceRoot
  const files = records(state.parameters.browserWorkspaceFiles)
  if (files.length === 0) return
  for (const file of files) {
    const path = typeof file.path === 'string' ? file.path.trim() : ''
    if (!path) continue
    const target = safeOwnedPath(workspaceRoot, path)
    await mkdir(dirname(target), { recursive: true })
    const content =
      typeof file.contentBase64 === 'string'
        ? Buffer.from(file.contentBase64, 'base64')
        : Buffer.from(typeof file.content === 'string' ? file.content : '', 'utf8')
    await writeFile(target, content)
  }
}

function runtimeManifest(value: unknown): CorpusRuntimeManifest | null {
  const item = record(value)
  if (item?.schema !== 'velaros/agent-lab-runtime@1' || typeof item.taskId !== 'string') return null
  const server = record(item.httpServer)
  const httpServer =
    server &&
    typeof server.port === 'number' &&
    Number.isInteger(server.port) &&
    server.port > 0 &&
    typeof server.url === 'string'
      ? { port: server.port, url: server.url }
      : null
  return {
    taskId: item.taskId,
    httpServer,
    scheduledTaskIds: strings(item.scheduledTaskIds),
    childPids: Array.isArray(item.childPids)
      ? item.childPids.filter(
          (pid): pid is number => typeof pid === 'number' && Number.isInteger(pid) && pid > 1
        )
      : [],
    browserWorkspaceRoot:
      typeof item.browserWorkspaceRoot === 'string' ? item.browserWorkspaceRoot : null,
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function createRuntimeState(root: string, taskId: string): CorpusRuntimeState {
  const definition = getDesktopCorpusTaskDefinition(taskId)
  return {
    root,
    taskId,
    parameters: definition.fixture.parameters ?? {},
    children: [],
    recoveredChildPids: [],
    scheduledTaskIds: [],
    scriptedInputs: strings(definition.fixture.parameters?.scriptedInputs),
    scriptedConfirmations: scriptedConfirmations(
      definition.fixture.parameters?.scriptedConfirmations
    ),
    browserState: {},
    imageAttachment: null,
    server: null,
    fixtureUrl: null,
    fixturePort: null,
    browserWorkspaceRoot: null,
  }
}

async function loadImageAttachment(state: CorpusRuntimeState): Promise<void> {
  if (
    state.parameters.imageFixture !== 'dashboard-values' ||
    state.parameters.imageDelivery === 'browser-page'
  )
    return
  const data = await readFile(join(state.root, 'input/dashboard.png'))
  state.imageAttachment = {
    id: `agent-lab-${state.taskId}-image`,
    kind: 'image',
    filename: 'dashboard.png',
    mediaType: 'image/png',
    data: data.toString('base64'),
    size: data.length,
  }
}

function startFixtureProcesses(state: CorpusRuntimeState): void {
  for (const script of strings(state.parameters.prestartProcesses)) {
    const child = spawn(process.execPath, [join(state.root, script)], {
      cwd: state.root,
      detached: false,
      stdio: 'ignore',
    })
    state.children.push(child)
  }
}

function scheduleFromFixture(specification: Readonly<Record<string, unknown>>): JsonObject {
  const rrule = typeof specification.rrule === 'string' ? specification.rrule : ''
  if (!rrule) throw new Error('Scheduled-task fixture requires an RRULE')
  return {
    kind: 'rrule',
    rrule,
    timezone: typeof specification.timezone === 'string' ? specification.timezone : 'Asia/Shanghai',
    startAt: Date.now(),
    endAt: null,
  }
}

function storageRoot(): string {
  return resolve(process.env.VELAR_AGENT_LAB_STORAGE_ROOT ?? '.velaros/data/storage')
}

function seedRuns(taskId: string, statuses: readonly string[]): void {
  if (statuses.length === 0) return
  const database = new Database(join(storageRoot(), 'db/vela.sqlite'))
  try {
    const insert = database.prepare(
      `INSERT INTO scheduled_task_runs (id, task_id, started_at, finished_at, status, detail)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    const update = database.prepare(
      'UPDATE scheduled_tasks SET last_run_at = ?, last_run_status = ? WHERE id = ?'
    )
    const base = Date.now() - statuses.length * 60_000
    const finalStatus = statuses[statuses.length - 1]!
    statuses.forEach((status, index) => {
      const at = base + index * 60_000
      insert.run(randomUUID(), taskId, at, at + 500, status, `fixture run ${index + 1}`)
    })
    update.run(base + (statuses.length - 1) * 60_000, finalStatus, taskId)
  } finally {
    database.close()
  }
}

async function seedSchedules(client: VelarHooksClient, state: CorpusRuntimeState): Promise<void> {
  for (const specification of records(state.parameters.preseedSchedules)) {
    const request: Record<string, JsonValue> = {
      kind: 'create_scheduled_task',
      name: String(specification.name ?? ''),
      prompt: String(specification.prompt ?? ''),
      schedule: scheduleFromFixture(specification),
      space: 'system',
      enabled: specification.enabled !== false,
    }
    if (specification.bindWorkspaceRoot === true) request.workspaceRoot = state.root
    const response = await client.command(request)
    if (!response.ok)
      throw new Error(`Failed to seed scheduled task: ${JSON.stringify(response.error)}`)
    const taskId = dataRecord(response)?.taskId
    if (typeof taskId !== 'string') throw new Error('Scheduled-task fixture returned no task id')
    state.scheduledTaskIds.push(taskId)
    seedRuns(taskId, strings(specification.runs))
  }
}

async function writeRuntimeManifest(state: CorpusRuntimeState): Promise<void> {
  await writeFile(
    join(state.root, '.agent-lab-runtime.json'),
    `${JSON.stringify(
      {
        schema: 'velaros/agent-lab-runtime@1',
        taskId: state.taskId,
        httpServer:
          state.fixturePort === null
            ? null
            : { pid: process.pid, port: state.fixturePort, url: state.fixtureUrl },
        scheduledTaskIds: state.scheduledTaskIds,
        childPids: [
          ...state.recoveredChildPids,
          ...state.children.flatMap((child) => (child.pid ? [child.pid] : [])),
        ],
        browserWorkspaceRoot: state.browserWorkspaceRoot,
      },
      null,
      2
    )}\n`,
    'utf8'
  )
}

export function scheduleProposalInputs(value: unknown): ReadonlyArray<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = []
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    const item = record(node)
    if (!item) return
    if (item.type === 'tool-call' && item.toolName === 'schedule:propose' && record(item.input)) {
      found.push(record(item.input)!)
    }
    Object.values(item).forEach(visit)
  }
  visit(value)
  return found
}

function proposalSchedule(input: Readonly<Record<string, unknown>>): JsonObject {
  const rrule = typeof input.rrule === 'string' ? input.rrule.trim() : ''
  if (!rrule) {
    throw new Error(
      'Agent Lab schedule confirmation requires the proposal to contain explicit RRULE'
    )
  }
  return {
    kind: 'rrule',
    rrule: rrule.replace(/^RRULE:/iu, ''),
    timezone: typeof input.timezone === 'string' ? input.timezone : 'Asia/Shanghai',
    startAt: Date.now(),
    endAt: null,
  }
}

export class DesktopCorpusRuntimeManager {
  private readonly states = new Map<string, CorpusRuntimeState>()

  public async ownsExisting(session: SessionHandle, setup: JourneySetup | null): Promise<boolean> {
    if (!setup?.adapter.endsWith('-corpus')) return false
    const taskId = setup.parameters.taskId
    const root = session.metadata.workspaceRoot
    if (typeof taskId !== 'string' || typeof root !== 'string') return false
    const manifestValue = await readFile(join(root, '.agent-lab-runtime.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    return runtimeManifest(manifestValue)?.taskId === taskId
  }

  public async prepare(
    session: SessionHandle,
    setup: JourneySetup | null,
    client: VelarHooksClient
  ): Promise<void> {
    if (!setup?.adapter.endsWith('-corpus')) return
    const taskId = setup.parameters.taskId
    const root = session.metadata.workspaceRoot
    if (typeof taskId !== 'string' || typeof root !== 'string') return
    const state = createRuntimeState(root, taskId)
    this.states.set(session.id, state)
    if (
      state.parameters.fixtureSite ||
      state.parameters.prestartHttpServer === true ||
      record(state.parameters.browserPages)
    ) {
      await listenFixtureServer(state)
      await seedBrowserWorkspaceFiles(state)
    }
    await loadImageAttachment(state)
    if (record(state.parameters.browserPages)) await persistBrowserState(state)
    startFixtureProcesses(state)
    await seedSchedules(client, state)
    await writeRuntimeManifest(state)
  }

  public async adoptExisting(
    session: SessionHandle,
    setup: JourneySetup | null,
    options: { readonly executionNeedsFixtures: boolean }
  ): Promise<void> {
    if (!setup?.adapter.endsWith('-corpus')) return
    const taskId = setup.parameters.taskId
    const root = session.metadata.workspaceRoot
    if (typeof taskId !== 'string' || typeof root !== 'string') return
    const manifestValue = await readFile(join(root, '.agent-lab-runtime.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    const manifest = runtimeManifest(manifestValue)
    if (!manifest || manifest.taskId !== taskId) {
      throw new Error(`Cannot recover ${taskId}: the owned runtime manifest is missing or stale`)
    }
    const state = createRuntimeState(root, taskId)
    state.scheduledTaskIds.push(...manifest.scheduledTaskIds)
    state.recoveredChildPids.push(...manifest.childPids.filter(processIsAlive))
    if (manifest.httpServer) {
      state.fixturePort = manifest.httpServer.port
      state.fixtureUrl = manifest.httpServer.url
    }
    state.browserWorkspaceRoot = manifest.browserWorkspaceRoot
    const savedBrowserState = await readFile(join(root, '.agent-lab-browser-state.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    const parsedBrowserState = record(savedBrowserState)
    if (parsedBrowserState) {
      Object.assign(
        state.browserState,
        Object.fromEntries(
          Object.entries(parsedBrowserState).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
          )
        )
      )
    }
    await loadImageAttachment(state)
    this.states.set(session.id, state)
    if (!options.executionNeedsFixtures) return
    if (
      state.parameters.fixtureSite ||
      state.parameters.prestartHttpServer === true ||
      record(state.parameters.browserPages)
    ) {
      if (!manifest.httpServer) {
        throw new Error(`Cannot recover ${taskId}: the fixture server identity was not persisted`)
      }
      await listenFixtureServer(state, manifest.httpServer.port)
    }
    if (
      strings(state.parameters.prestartProcesses).length > 0 &&
      state.recoveredChildPids.length === 0
    ) {
      startFixtureProcesses(state)
    }
    await writeRuntimeManifest(state)
  }

  public renderPrompt(session: SessionHandle, prompt: string): string {
    const state = this.states.get(session.id)
    if (!state) return prompt
    return prompt
      .replaceAll('{{FIXTURE_URL}}', state.fixtureUrl ?? '<fixture-unavailable>')
      .replaceAll('{{FIXTURE_PORT}}', String(state.fixturePort ?? ''))
  }

  public fixtureUrl(session: SessionHandle): string {
    const url = this.states.get(session.id)?.fixtureUrl
    if (!url) throw new Error('Browser corpus session has no isolated fixture URL')
    return url
  }

  public imageAttachment(session: SessionHandle): JsonObject | null {
    return this.states.get(session.id)?.imageAttachment ?? null
  }

  public async resolvePendingInteraction(
    session: SessionHandle,
    client: VelarHooksClient
  ): Promise<boolean> {
    const sessionId = session.externalId ?? session.id
    const statusResponse = await client.command({ kind: 'get_runtime_status', sessionId })
    if (!statusResponse.ok) {
      throw new Error(
        `Failed to inspect pending interaction: ${JSON.stringify(statusResponse.error)}`
      )
    }
    const status = dataRecord(statusResponse)
    const state = this.states.get(session.id)
    if (status?.hasPendingConfirmation === true) {
      const confirmationId = record(status.pendingConfirmation)?.confirmationId
      if (typeof confirmationId !== 'string' || !confirmationId)
        throw new Error('Pending confirmation has no identity; refresh the observed request.')
      const scripted = state?.scriptedConfirmations[0]
      const request: Record<string, JsonValue> = {
        kind: 'resolve_confirmation',
        sessionId,
        confirmationId,
        approved: true,
      }
      if (scripted) {
        request.cardResults = [
          {
            cardId: scripted.cardId,
            actionKind: 'submit_form',
            approved: true,
            values: scripted.values,
          },
        ]
      }
      const response = await client.command(request)
      if (!response.ok) {
        throw new Error(`Failed to resolve pending confirmation: ${JSON.stringify(response.error)}`)
      }
      if (scripted) state?.scriptedConfirmations.shift()
      return true
    }
    if (status?.hasPendingInput === true) {
      const answer = state?.scriptedInputs.shift()
      if (!answer) return false
      const response = await client.command({ kind: 'provide_input', sessionId, answer })
      if (!response.ok) {
        throw new Error(`Failed to provide scripted input: ${JSON.stringify(response.error)}`)
      }
      return true
    }
    return false
  }

  public async confirmScheduleProposal(
    session: SessionHandle,
    client: VelarHooksClient
  ): Promise<void> {
    const state = this.states.get(session.id)
    if (state?.parameters.confirmScheduleProposal !== true) return
    const response = await client.command({
      kind: 'get_debug',
      sessionId: session.externalId ?? session.id,
      limit: 200,
      full: true,
    })
    if (!response.ok)
      throw new Error(`Failed to inspect schedule proposal: ${JSON.stringify(response.error)}`)
    const input = scheduleProposalInputs(response.data).at(-1)
    if (!input) throw new Error('No schedule:propose input was captured')
    const request: Record<string, JsonValue> = {
      kind: 'create_scheduled_task',
      name: String(input.name ?? ''),
      prompt: String(input.prompt ?? ''),
      schedule: proposalSchedule(input),
      space: input.space === 'browser' || input.space === 'project' ? input.space : 'system',
      enabled: true,
    }
    if (typeof input.workspaceRoot === 'string') request.workspaceRoot = input.workspaceRoot
    if (typeof input.browserUrl === 'string') request.browserUrl = input.browserUrl
    const createResponse = await client.command(request)
    if (!createResponse.ok)
      throw new Error(
        `Failed to confirm schedule proposal: ${JSON.stringify(createResponse.error)}`
      )
    const taskId = dataRecord(createResponse)?.taskId
    if (typeof taskId !== 'string')
      throw new Error('Confirmed schedule proposal returned no task id')
    state.scheduledTaskIds.push(taskId)
    await writeRuntimeManifest(state)
  }

  public async close(session: SessionHandle): Promise<void> {
    const state = this.states.get(session.id)
    if (!state) return
    this.states.delete(session.id)
    await new Promise<void>((done) => {
      if (!state.server) return done()
      state.server.close(() => done())
    })
    for (const child of state.children) {
      if (child.pid && child.exitCode === null) child.kill('SIGTERM')
    }
    for (const pid of state.recoveredChildPids) {
      if (!processIsAlive(pid)) continue
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        // arch-guard:silent-catch-ok recovered fixture process may exit between probe and kill.
      }
    }
    if (state.scheduledTaskIds.length > 0) {
      const database = new Database(join(storageRoot(), 'db/vela.sqlite'))
      try {
        const deleteTask = database.prepare('DELETE FROM scheduled_tasks WHERE id = ?')
        for (const taskId of state.scheduledTaskIds) deleteTask.run(taskId)
      } finally {
        database.close()
      }
    }
    const processes = await new Promise<string>((done) => {
      const child = spawn('/bin/ps', ['-axo', 'pid=,command='], {
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const chunks: Buffer[] = []
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
      child.once('close', () => done(Buffer.concat(chunks).toString('utf8')))
      child.once('error', () => done(''))
    })
    for (const line of processes.split('\n')) {
      const match = line.match(/^\s*(\d+)\s+(.+)$/u)
      if (!match || !match[2]!.includes(state.root)) continue
      const pid = Number(match[1])
      if (pid > 1 && pid !== process.pid) {
        try {
          process.kill(pid, 'SIGTERM')
        } catch {
          // arch-guard:silent-catch-ok owned fixture process may exit between ps and kill.
        }
      }
    }
    if (state.browserWorkspaceRoot) {
      await rm(state.browserWorkspaceRoot, { recursive: true, force: true })
    }
  }
}
