// 用途：隔离浏览器中验收真实引导宿主、遮罩与持久化交互。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../../../../../../', import.meta.url))
const storageKey = 'velaros.onboarding.tour.v1'
const fixturePath = '/tests/src/renderer/features/onboarding/browser/index.html'

// 仅替换应用外围上下文，不替换引导组件、控制器、定时器或存储实现。
const boundaryModules = {
  '@/hooks/app/useDesktopUpdate': `export function useDesktopUpdateState() { return new URLSearchParams(location.search).has('update') ? { phase: 'available', targetVersion: '999.0.0' } : { phase: 'idle' } }`,
  '@/runtime/account/CloudAccountContext': `export function useCloudAccount() { return { state: { status: 'signed-out' } } }`,
  '@/i18n/core/I18nContext': `export function useI18n() { return { t: key => key } }`,
}

test(
  'real TourHost preserves first-run, skip, reload, legacy updates and manual replay',
  { timeout: 90000 },
  async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), 'velaros-onboarding-vite-'))
    let server
    let browser
    const errors = []
    try {
      server = await createServer({
        configFile: false,
        root,
        cacheDir,
        optimizeDeps: { entries: [resolve(root, fixturePath.slice(1))] },
        esbuild: { jsx: 'automatic' },
        plugins: [
          {
            name: 'onboarding-test-boundaries',
            enforce: 'pre',
            resolveId(id) {
              const normalized = id.replaceAll('\\', '/').replace(/\.(?:ts|tsx)$/, '')
              const boundary = Object.keys(boundaryModules).find(
                (key) =>
                  id === key ||
                  normalized ===
                    resolve(root, 'src/renderer/src', key.slice(2)).replaceAll('\\', '/')
              )
              return boundary ? `\0${boundary}` : null
            },
            load(id) {
              return boundaryModules[id.slice(1)] ?? null
            },
          },
        ],
        resolve: {
          alias: {
            '@': resolve(root, 'src/renderer/src'),
            '@shared': resolve(root, 'src/shared'),
            '@ipc': resolve(root, 'packages/ipc/src'),
          },
        },
        server: { host: '127.0.0.1', port: 0, watch: null },
      })
      await server.listen()
      console.info('VITE_READY')
      const address = server.httpServer.address()
      const url = `http://127.0.0.1:${address.port}${fixturePath}`
      browser = await chromium.launch({ headless: true, timeout: 15000 })
      console.info('BROWSER_READY')
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
      page.setDefaultTimeout(15000)
      page.on('pageerror', (error) => {
        errors.push(error.message)
        console.info('PAGE_ERROR', error.message)
      })
      await page.goto(url)
      console.info('PAGE_READY')
      await page.locator('div[data-tour-step="welcome"]').waitFor({ state: 'visible' })
      assert.equal(
        await page.evaluate(
          (key) => JSON.parse(localStorage.getItem(key)).records['new-user'].status,
          storageKey
        ),
        'shown'
      )
      await page.getByRole('button', { name: 'tour.close', exact: true }).click()
      await page.locator('div[data-tour-step]').waitFor({ state: 'detached' })
      assert.equal(
        await page.evaluate(
          (key) => JSON.parse(localStorage.getItem(key)).records['new-user'].status,
          storageKey
        ),
        'skipped'
      )
      await page.reload()
      await page.locator('#replay').waitFor()
      await page.waitForTimeout(1000)
      assert.equal(await page.locator('div[data-tour-step]').count(), 0)
      await page.locator('#replay').click()
      await page.locator('div[data-tour-step="welcome"]').waitFor({ state: 'visible' })
      await page.getByRole('button', { name: 'tour.close', exact: true }).click()
      for (const status of ['shown', 'completed', 'skipped']) {
        await page.evaluate(
          ({ key, status }) =>
            localStorage.setItem(
              key,
              JSON.stringify({
                records: {
                  'new-user': { version: 1, status, finishedAt: 1 },
                  'desktop-update:0.1.0': { version: 1, status, finishedAt: 1 },
                },
              })
            ),
          { key: storageKey, status }
        )
        await page.goto(`${url}?update=1`)
        await page.locator('#replay').waitFor()
        await page.waitForTimeout(1000)
        assert.equal(await page.locator('div[data-tour-step]').count(), 0, status)
      }
      // 未看过更新入口教学的老用户仍能看一次，然后刷新不再弹出。
      await page.evaluate(
        (key) =>
          localStorage.setItem(
            key,
            JSON.stringify({
              records: { 'new-user': { version: 1, status: 'completed', finishedAt: 1 } },
            })
          ),
        storageKey
      )
      await page.reload()
      await page.locator('div[data-tour-step="desktop-update-entry"]').waitFor({ state: 'visible' })
      await page.getByRole('button', { name: 'tour.close', exact: true }).click()
      await page.reload()
      await page.locator('#replay').waitFor()
      await page.waitForTimeout(1000)
      assert.equal(await page.locator('div[data-tour-step]').count(), 0)
      assert.deepEqual(errors, [])
      console.info(
        'ONBOARDING_BROWSER_PASS: first-run, skip, reload, manual replay, 3 legacy statuses, update first-run'
      )
    } finally {
      await browser?.close()
      assert.equal(browser?.isConnected() ?? false, false)
      await server?.close()
      assert.equal(server?.httpServer?.listening ?? false, false)
      await rm(cacheDir, { recursive: true, force: true })
      console.info('ONBOARDING_BROWSER_CLEANUP: browser disconnected; Vite stopped; cache removed')
    }
  }
)
