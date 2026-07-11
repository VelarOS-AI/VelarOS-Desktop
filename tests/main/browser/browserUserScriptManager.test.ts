import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import {
  BrowserUserScriptManager,
  browserUserScriptPatternMatches,
} from '../../../packages/browser-runtime/src'
import { AgentBrowserToolContextHelper } from '../../../src/main/agent/context/BrowserTools'
import {
  BrowserUserScriptService,
  resolveBrowserUserScriptStorageRoot,
} from '../../../src/main/browser/BrowserUserScriptService'
import { createBrowserWorkspaceFileAccess } from '../../../src/main/BrowserWorkspaceFileAccess'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function createManager() {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-userscripts-'))
  temporaryRoots.push(workspaceRoot)
  const access = createBrowserWorkspaceFileAccess(workspaceRoot)
  return {
    manager: new BrowserUserScriptManager(access),
    access,
    context: { url: 'https://shop.example.com/cart', workspaceRoot },
  }
}

describe('BrowserUserScriptManager', () => {
  test('keeps semantic version separate from the monotonic execution revision', async () => {
    const { manager, context } = await createManager()
    const created = await manager.createScript(
      context,
      {
        name: 'Checkout helper',
        code: 'globalThis.checkoutHelper = true',
        version: '1.2.3-beta.1',
        match: ['https://shop.example.com/*'],
      },
      { source: 'agent', enabled: false }
    )

    expect(created.script.version).toBe('1.2.3-beta.1')
    expect(created.script.revision).toBe(1)
    expect(created.script.enabled).toBe(false)

    await manager.setScriptEnabled(context, created.script.id, true)
    const updated = await manager.updateScript(
      context,
      created.script.id,
      { code: 'globalThis.checkoutHelper = false', version: '2026.07.11' },
      { disableAfterExecutionChange: true }
    )
    expect(updated.script.version).toBe('2026.07.11')
    expect(updated.script.revision).toBe(2)
    expect(updated.script.enabled).toBe(false)

    const read = await manager.readScript(context, created.script.id)
    expect(read.code).toContain('checkoutHelper = false')
  })

  test('uses one matcher truth for overview and runnable injection candidates', async () => {
    const { manager, context } = await createManager()
    const created = await manager.createScript(
      context,
      {
        name: 'Shop helper',
        code: 'globalThis.shopHelper = true',
        match: ['https://*.example.com/*'],
        excludeMatch: ['https://shop.example.com/admin/*'],
      },
      { source: 'user-import', enabled: true }
    )

    const overview = await manager.getOverview(context)
    expect(overview.matchedScriptIds).toEqual([created.script.id])
    expect((await manager.listRunnable(context.url)).map((entry) => entry.script.id)).toEqual([
      created.script.id,
    ])
    expect(await manager.listRunnable('https://shop.example.com/admin/users')).toEqual([])
  })

  test('deletes code and metadata together', async () => {
    const { manager, context } = await createManager()
    const created = await manager.createScript(
      context,
      { name: 'Temporary', code: 'void 0', match: ['<all_urls>'] },
      { source: 'user-import', enabled: false }
    )
    const deleted = await manager.deleteScript(context, created.script.id)
    expect(deleted.overview.scripts).toEqual([])
    await expect(manager.readScript(context, created.script.id)).rejects.toThrow('找不到用户脚本')
  })

  test('keeps a stable user-controlled injection order', async () => {
    const { manager, context } = await createManager()
    const first = await manager.createScript(
      context,
      { name: 'First', code: 'globalThis.order = [1]', match: ['<all_urls>'] },
      { source: 'user-import', enabled: true }
    )
    const second = await manager.createScript(
      context,
      { name: 'Second', code: 'globalThis.order.push(2)', match: ['<all_urls>'] },
      { source: 'user-import', enabled: true }
    )

    await manager.moveScript(context, second.script.id, 'up')
    expect((await manager.getOverview(context)).scripts.map((script) => script.id)).toEqual([
      second.script.id,
      first.script.id,
    ])
    expect((await manager.listRunnable(context.url)).map((entry) => entry.script.id)).toEqual([
      second.script.id,
      first.script.id,
    ])
  })

  test('rejects incomplete indexes instead of migrating an older shape', async () => {
    const { manager, access, context } = await createManager()
    await manager.createScript(
      context,
      { name: 'Strict contract', code: 'void 0', match: ['<all_urls>'] },
      { source: 'user', enabled: true }
    )
    const stored = await access.readFile('scripts/index.json')
    const index = JSON.parse(stored.content) as { scripts: Array<Record<string, unknown>> }
    delete index.scripts[0]!.position
    await access.writeFile('scripts/index.json', JSON.stringify(index), { overwrite: true })

    await expect(manager.getOverview(context)).rejects.toThrow('position')
  })
})

describe('browser user script match patterns', () => {
  test('supports all_urls, wildcard scheme and subdomain hosts without matching unsafe protocols', () => {
    expect(browserUserScriptPatternMatches('https://example.com/path', '<all_urls>')).toBe(true)
    expect(browserUserScriptPatternMatches('file:///tmp/a', '<all_urls>')).toBe(false)
    expect(browserUserScriptPatternMatches('http://a.example.com/path', '*://*.example.com/*')).toBe(true)
    expect(browserUserScriptPatternMatches('https://other.test/path', '*://*.example.com/*')).toBe(false)
  })

})

describe('Agent browser user script approval boundary', () => {
  test('requires a manual Host confirmation for main-world persistent scripts', async () => {
    const browserRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-userscript-approval-'))
    temporaryRoots.push(browserRoot)
    const workspaceRoot = join(browserRoot, 'example-site')
    await mkdir(workspaceRoot, { recursive: true })
    const context = { url: 'https://example.com/', workspaceRoot }
    const confirmations: unknown[] = []
    const build = (execution?: unknown) => new AgentBrowserToolContextHelper().buildBrowser({
      abortSignal: new AbortController().signal,
      browserRuntime: {
        getPageState: async () => ({ url: context.url }),
        runUserScript: async () => {
          throw new Error('not used')
        },
      },
      browserSessionId: 'browser-session',
      projectSessionId: 'project-session',
      execution,
      getBrowserContext: () => context,
      isBrowserModeActive: () => true,
      workspaceRootService: { getBrowserSiteContext: () => context },
    } as never)
    const request = {
      action: 'create' as const,
      script: {
        name: 'Main world helper',
        code: 'void 0',
        match: ['https://example.com/*'],
        world: 'main' as const,
      },
    }

    await expect(build().manageUserScripts(request)).rejects.toThrow('需要用户明确确认')
    const api = build({
      awaitConfirmation: async (_message: string, _signal: AbortSignal, options: unknown) => {
        confirmations.push(options)
      },
    })
    const result = await api.manageUserScripts(request)
    expect(confirmations).toEqual([
      expect.objectContaining({ requireManualApproval: true, approvalRisk: 'high' }),
    ])
    expect(result.script?.enabled).toBe(false)
  })
})

describe('BrowserUserScriptService page-ready injection', () => {
  test('injects only enabled matches and isolates one script failure from the next', async () => {
    const browserRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-userscript-inject-'))
    temporaryRoots.push(browserRoot)
    const workspaceRoot = join(browserRoot, 'example-site')
    await mkdir(workspaceRoot, { recursive: true })
    const context = { url: 'https://example.com/page', workspaceRoot }
    const manager = new BrowserUserScriptManager(
      createBrowserWorkspaceFileAccess(resolveBrowserUserScriptStorageRoot(workspaceRoot))
    )
    const failing = await manager.createScript(
      context,
      { name: 'Failing', code: 'throw new Error("boom")', match: ['https://example.com/*'] },
      { source: 'user-import', enabled: true }
    )
    const succeeding = await manager.createScript(
      context,
      { name: 'Succeeding', code: 'globalThis.ok = true', match: ['https://example.com/*'] },
      { source: 'user-import', enabled: true }
    )
    await manager.createScript(
      context,
      { name: 'Disabled', code: 'globalThis.disabled = true', match: ['https://example.com/*'] },
      { source: 'user-import', enabled: false }
    )
    await manager.createScript(
      context,
      { name: 'Other site', code: 'globalThis.other = true', match: ['https://other.test/*'] },
      { source: 'user-import', enabled: true }
    )
    const calls: string[] = []
    const service = new BrowserUserScriptService(
      { getBrowserSiteContext: () => context } as never,
      {
        getPageState: async () => ({ url: context.url }),
        runUserScript: async (_sessionId, _context, candidate) => {
          calls.push(candidate.script.id)
          if (candidate.script.id === failing.script.id) throw new Error('host injection failed')
          const now = Date.now()
          return {
            status: 'success',
            url: context.url,
            documentId: 'doc-1',
            scriptRevision: candidate.script.revision,
            startedAt: now,
            finishedAt: now,
          }
        },
      }
    )

    await service.injectMatchingScripts('browser-session', context.url)

    expect(calls).toEqual([failing.script.id, succeeding.script.id])
    expect((await manager.readScript(context, failing.script.id)).script.lastRun).toMatchObject({
      status: 'error',
      error: 'host injection failed',
    })
    expect((await manager.readScript(context, succeeding.script.id)).script.lastRun).toMatchObject({
      status: 'success',
      documentId: 'doc-1',
    })
  })

  test('shares scripts across site workspaces in the same browser session', async () => {
    const browserRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-userscript-global-'))
    temporaryRoots.push(browserRoot)
    const firstSiteRoot = join(browserRoot, 'first-site')
    const secondSiteRoot = join(browserRoot, 'second-site')
    await Promise.all([
      mkdir(firstSiteRoot, { recursive: true }),
      mkdir(secondSiteRoot, { recursive: true }),
    ])
    const firstContext = { url: 'https://first.example/', workspaceRoot: firstSiteRoot }
    const secondContext = { url: 'https://second.example/', workspaceRoot: secondSiteRoot }
    const manager = new BrowserUserScriptManager(
      createBrowserWorkspaceFileAccess(resolveBrowserUserScriptStorageRoot(firstSiteRoot))
    )
    const created = await manager.createScript(
      firstContext,
      {
        name: 'Cross-site helper',
        code: 'globalThis.crossSite = true',
        match: ['https://second.example/*'],
      },
      { source: 'user-import', enabled: true }
    )

    const service = new BrowserUserScriptService(
      { getBrowserSiteContext: () => secondContext } as never,
      {
        getPageState: async () => ({ url: secondContext.url }),
        runUserScript: async (_sessionId, _context, candidate) => ({
          status: 'success',
          url: secondContext.url,
          documentId: 'doc-second',
          scriptRevision: candidate.script.revision,
          startedAt: 1,
          finishedAt: 2,
        }),
      }
    )
    await service.injectMatchingScripts('browser-session', secondContext.url)

    expect((await manager.readScript(secondContext, created.script.id)).script.lastRun).toMatchObject({
      status: 'success',
      documentId: 'doc-second',
    })
  })
})
