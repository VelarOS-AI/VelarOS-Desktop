// 用途：通过设置页、preload、可信主窗口和临时安装库验证 ZIP 分享与导入回环。
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { _electron as electron, expect } from 'playwright/test'
import JSZip from 'jszip'

const repo = resolve(import.meta.dirname, '../../../../..')
const fixtures = join(import.meta.dirname, 'fixtures')

async function buildFixture(root) {
  const alias = {
    '@velaros/ipc/feature-actions': join(repo, 'packages/ipc/src/feature-actions.ts'),
    '@velaros/ipc/feature-contract': join(repo, 'packages/ipc/src/feature-contract.ts'),
    '@velaros/ipc/protocol': join(repo, 'packages/ipc/src/protocol/index.ts'),
    '@velaros/ipc': join(repo, 'packages/ipc/src/index.ts'),
    '@main': join(repo, 'src/main'),
    '@shared': join(repo, 'src/shared'),
    '@': join(repo, 'src/renderer/src'),
  }
  const bundle = (entry, output, options) =>
    build({
      entryPoints: [entry],
      outfile: join(root, output),
      bundle: true,
      alias,
      logLevel: 'silent',
      ...options,
    })
  await Promise.all([
    bundle(join(fixtures, 'featureArchive.electron.mjs'), 'main.mjs', {
      platform: 'node',
      format: 'esm',
      packages: 'external',
    }),
    bundle(join(repo, 'src/preload/index.ts'), 'preload.cjs', {
      platform: 'browser',
      format: 'cjs',
      external: ['electron'],
    }),
    bundle(join(fixtures, 'featureArchive.renderer.jsx'), 'renderer.js', {
      platform: 'browser',
      format: 'iife',
      jsx: 'automatic',
      loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' },
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.hot': 'undefined' },
    }),
  ])
  await writeFile(
    join(root, 'index.html'),
    '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./renderer.css"><div id="root"></div><script src="./renderer.js"></script>'
  )
}

test('settings transfers Feature ZIPs between fresh profiles and resolves references without activating them', {
  timeout: 120_000,
}, async () => {
  const scratch = join(repo, '.velaros/workspace')
  await mkdir(scratch, { recursive: true })
  const root = await mkdtemp(join(scratch, 'feature-archive-ui-'))
  let app
  try {
    await buildFixture(root)
    const seedCatalog = process.env.VELAROS_TEST_FEATURE_ARCHIVE_CATALOG
    const errors = []
    async function launch(profile, catalog) {
      const data = join(root, profile)
      await assert.rejects(stat(data), { code: 'ENOENT' })
      const env = {
        ...process.env,
        VELAROS_DATA_ROOT: join(data, 'data'),
        VELAROS_SHARED_DATA_ROOT: join(data, 'shared'),
        ELECTRON_RENDERER_URL: '',
      }
      delete env.ELECTRON_RUN_AS_NODE
      app = await electron.launch({
        args: [join(root, 'main.mjs'), root, data, ...(catalog ? [catalog] : [])],
        env,
        cwd: repo,
        timeout: 10000,
      })
      const window = await app.firstWindow()
      const browserSession = await window.context().newCDPSession(window)
      await browserSession.send('Emulation.setFocusEmulationEnabled', { enabled: true })
      window.on('pageerror', (error) => errors.push(error.message))
      return window
    }
    let page = await launch('sender', seedCatalog)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const ipc = (channel, ...args) =>
      page.evaluate(
        ([channel, ...args]) => window.electron.ipcRenderer.invoke(channel, ...args),
        [channel, ...args]
      )
    const folder = button('Import folder')
    const choose = async (file) => {
      const importFile = button('Import file')
      await expect(importFile).toBeEnabled()
      const picked = page.waitForEvent('filechooser')
      await importFile.click()
      await (await picked).setFiles(file)
    }
    const chooseSave = async (file) => {
      await expect
        .poll(() => app.evaluate(() => globalThis.archiveDialogs.saves.length))
        .toBe(++saves)
      await app.evaluate((_electron, path) => globalThis.archiveDialogs.finishSave(path), file)
      await expect(folder).toBeEnabled()
    }
    const contents = async () => (await ipc('features:list')).data
    const host = button('Export MCP Server as ZIP')
    const hostSwitch = page.getByRole('switch', { name: 'Enable MCP Server', exact: true })
    const target = button('View details for MCP Server')
    let saves = 0
    await expect(host).toBeVisible()
    assert.equal(await host.innerText(), '')
    await hostSwitch.focus()
    await page.keyboard.press('Shift+Tab')
    await expect(host).toBeFocused()
    await expect(page.getByRole('tooltip')).toHaveText('Export MCP Server as ZIP')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(hostSwitch).toBeFocused()
    await folder.hover()
    await expect(page.getByRole('tooltip')).toHaveText(
      'Choose a Feature folder or a Codex skill folder.'
    )
    await folder.press('Space')
    await expect.poll(() => app.evaluate(() => globalThis.archiveDialogs.folders)).toBe(1)
    await expect(folder).toBeEnabled()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

    const selection = { id: 'mcp-server', generation: null }
    for (const bad of [
      { ...selection, destination: join(root, 'wrong.zip') },
      { id: 'mcp-server' },
      { ...selection, generation: '' },
    ])
      assert.equal((await ipc('features:export', bad)).error.code, 'VALIDATION')
    await app.evaluate(() => globalThis.archiveDialogs.tag('browser'))
    assert.equal((await ipc('features:export', selection)).error.code, 'FORBIDDEN')
    await app.evaluate(() => globalThis.archiveDialogs.tag('main'))
    await host.press('Enter')
    await expect(host).toBeDisabled()
    await host.evaluate((node) => node.click())
    assert.equal((await ipc('features:export', selection)).error.code, 'CONFLICT')
    await chooseSave(null)
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await host.click()
    const reference = join(root, 'mcp-server.zip')
    await chooseSave(reference)
    const options = await app.evaluate(() => globalThis.archiveDialogs.saves.at(-1))
    assert.equal(options.defaultPath, 'velaros-mcp-server.zip')
    assert.deepEqual(options.filters, [{ name: 'ZIP', extensions: ['zip'] }])
    assert.equal(
      JSON.parse(
        await (await JSZip.loadAsync(await readFile(reference))).file('feature.json').async('text')
      ).id,
      'mcp-server'
    )
    await page.getByRole('searchbox').fill('unrelated')
    await page.getByRole('button', { name: /^Available/ }).click()
    await expect(target).toHaveCount(0)
    await choose(reference)
    await expect(target).toBeFocused()
    await expect(hostSwitch).not.toBeChecked()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

    const source = join(root, 'local-feature')
    await cp(join(repo, 'tests/fixtures/features/text-metrics'), source, { recursive: true })
    await app.evaluate((_electron, dir) => {
      globalThis.archiveDialogs.directory = dir
    }, source)
    await folder.press('Enter')
    const local = button('Export 文本统计 as ZIP')
    await expect(local).toBeEnabled()
    const before = (await contents()).find((item) => item.id === 'text-metrics')
    assert.ok(before.generation)
    const archive = join(root, 'shared-feature.zip')
    await local.click()
    await chooseSave(archive)
    const zip = await JSZip.loadAsync(await readFile(archive))
    assert.equal(
      await zip.file('provider.mjs').async('string'),
      await readFile(join(source, 'provider.mjs'), 'utf8')
    )
    await page
      .getByRole('article')
      .filter({ has: local })
      .getByRole('button', { name: 'Uninstall', exact: true })
      .click()
    await page.getByRole('dialog').getByRole('button', { name: 'Uninstall', exact: true }).click()
    await expect(local).toHaveCount(0)
    await expect
      .poll(async () => (await contents()).some((item) => item.id === 'text-metrics'))
      .toBe(false)
    await choose(archive)
    await expect(local).toBeEnabled()
    const after = (await contents()).find((item) => item.id === 'text-metrics')
    assert.ok(after.generation && after.generation !== before.generation)
    assert.equal(after.distributionId, undefined)

    const stalePath = join(root, 'stale.zip')
    const stale = ipc('features:export', { id: before.id, generation: before.generation })
    await chooseSave(stalePath)
    assert.equal((await stale).error.code, 'CONFLICT')
    await assert.rejects(stat(stalePath), { code: 'ENOENT' })

    const extra = join(root, 'manifest-folder')
    await mkdir(extra)
    const manifest = join(extra, 'feature.json')
    await writeFile(
      manifest,
      JSON.stringify({
        schemaVersion: 1,
        id: 'selected-manifest',
        name: 'Selected manifest',
        description: 'Selected through the file picker',
        version: '1.0.0',
      })
    )
    await choose(manifest)
    await expect(button('Export Selected manifest as ZIP')).toBeEnabled()

    const official = (await contents()).find((item) => item.distributionId === 'markitdown')
    assert.equal(official.installed, false)
    const referenceFile = async (id, source) => {
      const file = join(root, 'reference.zip')
      const zip = new JSZip().file(
        'feature.json',
        JSON.stringify({ format: 'velaros-feature-reference/v1', source, id })
      )
      await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }))
      await choose(file)
    }
    await referenceFile(official.id, 'official')
    const officialCard = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: 'MarkItDown', exact: true }) })
    await expect(officialCard.getByRole('button', { name: /View details/ })).toBeFocused()
    await expect(
      officialCard.getByRole('button', { name: 'Install MarkItDown', exact: true })
    ).toBeEnabled()
    await expect(officialCard.getByRole('button', { name: /as ZIP/ })).toHaveCount(0)
    await page.evaluate(() => window.setArchiveTestLocale('zh-CN'))
    const zhLocal = button('将“文本统计”导出为 ZIP')
    await zhLocal.hover()
    await expect(page.getByRole('tooltip')).toHaveText('将“文本统计”导出为 ZIP')
    await button('导入文件').focus()
    await expect(page.getByRole('tooltip')).toHaveText(
      '选择 ZIP、.skill、Markdown 或 feature.json 文件。'
    )
    await page.evaluate(() => window.setArchiveTestLocale('en-US'))
    await referenceFile('text-metrics', 'builtin')
    await expect(
      page.getByText('This shared Feature is unavailable in your catalog.')
    ).toBeVisible()

    let officialArchive
    if (seedCatalog) {
      await officialCard.getByRole('button', { name: 'Install MarkItDown', exact: true }).click()
      const exportOfficial = button('Export MarkItDown as ZIP')
      await expect(exportOfficial).toBeEnabled({ timeout: 90_000 })
      await exportOfficial.click()
      officialArchive = join(root, 'markitdown.zip')
      await chooseSave(officialArchive)
      const officialZip = await JSZip.loadAsync(await readFile(officialArchive), {
        checkCRC32: true,
      })
      assert.deepEqual(Object.keys(officialZip.files).sort(), ['README.md', 'feature.json'])
      assert.deepEqual(JSON.parse(await officialZip.file('feature.json').async('text')), {
        format: 'velaros-feature-reference/v1',
        source: 'official',
        id: official.id,
      })
    }

    await app.close()
    app = undefined
    page = await launch('receiver')
    assert.equal(
      (await contents()).some((item) => item.id === 'text-metrics'),
      false
    )
    await choose(archive)
    await expect(button('Export 文本统计 as ZIP')).toBeEnabled()
    const transferred = (await contents()).find((item) => item.id === 'text-metrics')
    assert.ok(transferred.generation && transferred.generation !== before.generation)
    assert.equal(transferred.distributionId, undefined)
    assert.deepEqual(transferred.contributes, before.contributes)

    await choose(reference)
    await expect(button('View details for MCP Server')).toBeFocused()
    await expect(page.getByRole('switch', { name: 'Enable MCP Server' })).not.toBeChecked()
    if (officialArchive) {
      await choose(officialArchive)
      const receivedCard = page
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: 'MarkItDown', exact: true }) })
      await expect(receivedCard.getByRole('button', { name: /View details/ })).toBeFocused()
      await expect(
        receivedCard.getByRole('button', { name: 'Install MarkItDown', exact: true })
      ).toBeEnabled()
      assert.equal((await contents()).find((item) => item.id === official.id).installed, false)
    }
    assert.deepEqual(errors, [])
  } finally {
    try {
      await app?.close()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
})
