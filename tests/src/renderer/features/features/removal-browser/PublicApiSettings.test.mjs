import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'
import { boundaryModules, fixturePath } from './browserFixture.mjs'

test('Feature switches and local API grants follow the live catalog and signed-in account', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      await page.addInitScript(() => {
        window.copies = 0
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async () => {
              window.copies++
            },
          },
        })
      })
      await page.goto(url)
      const action = (name, value) =>
        page.evaluate(({ name, value }) => window.featureRemovalProof[name](value), { name, value })
      const button = (name) => page.getByRole('button', { name, exact: true })
      const settle = () => page.evaluate(() => new Promise(requestAnimationFrame))
      const complete = async (method, response) => {
        const pending = await page.waitForFunction(
          (method) =>
            window.featureRemovalProof
              .snapshot()
              .requests.findIndex((r) => r.method === method && !r.settled) + 1,
          method
        )
        const index = (await pending.jsonValue()) - 1
        const { input } = (await action('snapshot')).requests[index]
        await page.evaluate(
          ({ index, response }) => window.featureRemovalProof.complete(index, response),
          { index, response }
        )
        await settle()
        return input
      }
      const feature = {
        id: 'mcp-server',
        name: 'MCP Server',
        builtin: true,
        generation: null,
        enabled: true,
        delivery: 'builtin',
      }
      const endpoint = 'http://127.0.0.1:12345'
      const taskLabel = { 'en-US': 'Scheduled tasks', 'zh-CN': '计划任务' }
      const noteLabel = { 'en-US': 'Report operations', 'zh-CN': '报告操作' }
      const choice = {
        id: 'installation-choice',
        label: { 'en-US': 'Inspect pages', 'zh-CN': '检查页数' },
        identity: {
          featureId: '@example/reports',
          version: '1.0.0',
          generation: 'first',
          operation: 'pages',
        },
      }
      const catalog = {
        operations: [
          {
            scope: 'tasks:read',
            feature: 'scheduled-tasks',
            tool: 'velaros_list_tasks',
            resource: 'scheduled-tasks',
            label: { 'en-US': 'Read tasks', 'zh-CN': '读取任务' },
          },
          {
            scope: 'feature-operations:invoke',
            feature: 'mcp-server',
            tool: 'velaros_invoke_feature',
            resource: 'feature-operations',
            label: { 'en-US': 'Invoke operation', 'zh-CN': '调用操作' },
          },
        ],
        resources: [
          { key: 'scheduled-tasks', label: taskLabel, allowAll: true },
          { key: 'feature-operations', label: noteLabel, allowAll: false, options: [choice] },
        ],
      }
      const app = {
        appId: 'reader',
        name: 'Reader',
        scopes: ['tasks:read', 'feature-operations:invoke'],
        resources: { 'feature-operations': [choice.id] },
      }
      const resources = { ...app.resources, 'scheduled-tasks': 'all' }
      const list = (enabled, tasksEnabled = true) =>
        complete('list', {
          features: [
            { ...feature, enabled },
            { ...feature, id: 'scheduled-tasks', name: 'Scheduled tasks', enabled: tasksEnabled },
          ],
        })
      const detail = () => button('View details for MCP Server').click()
      const manage = () => button('Manage app access').click()
      const add = () => button('Authorize application').click()
      const toggle = page.getByRole('switch', { name: 'Enable MCP Server' })
      await action('mount')
      await list(true)
      await toggle.click()
      assert.deepEqual(await complete('enabled', { failure: 'Toggle failed' }), {
        id: 'mcp-server',
        enabled: false,
      })
      assert.equal(await toggle.isChecked(), true)
      await toggle.click()
      await complete('enabled', {})
      await list(false)
      assert.equal(await toggle.isChecked(), false)
      await toggle.click()
      assert.deepEqual(await complete('enabled', {}), { id: 'mcp-server', enabled: true })
      await list(true)
      await detail()
      await button('Manage app access').waitFor()
      assert.ok(!(await action('snapshot')).requests.some((r) => r.method.startsWith('api-')))
      await manage()
      await complete('api-list', { data: { catalog, endpoint, apps: [] } })
      await page.getByText(`${endpoint}/mcp`, { exact: true }).waitFor()
      await add()
      await page.getByLabel('Application ID', { exact: true }).fill(app.appId)
      await page.getByLabel('Application name').fill(app.name)
      await page.getByLabel('Read tasks', { exact: true }).check()
      await page.getByLabel('Invoke operation', { exact: true }).check()
      const report = page.getByRole('group', { name: 'Report operations' })
      await report
        .getByLabel('Inspect pages (@example/reports / 1.0.0 / first / pages)', { exact: true })
        .check()
      assert.equal(await report.getByText('All current and future items').count(), 0)
      await action('setLocale', 'zh-CN')
      const localized = page.getByRole('group', { name: '报告操作' })
      assert.equal(
        await localized
          .getByLabel('检查页数（@example/reports / 1.0.0 / first / pages）', { exact: true })
          .isChecked(),
        true
      )
      await page
        .getByRole('group', { name: '计划任务' })
        .getByLabel('授权 ID（用逗号分隔）')
        .waitFor()
      await action('setLocale', 'en-US')
      await button('Issue token').click()
      const token = 'test-once-only'
      assert.deepEqual(await complete('api-issue', { data: { app, token } }), {
        appId: app.appId,
        name: app.name,
        scopes: app.scopes,
        resources: app.resources,
      })
      await page.getByText(token, { exact: true }).waitFor()
      await page.getByText('Report operations · Inspect pages', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.copies), 0)
      await button('Copy token').click()
      assert.equal(await page.evaluate(() => window.copies), 1)
      assert.equal(
        await page.evaluate(
          (token) =>
            [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(
              (s) => s.includes(token)
            ),
          token
        ),
        false
      )
      await button('Edit permissions').click()
      await page.getByText(token, { exact: true }).waitFor({ state: 'detached' })
      const tasks = page.getByRole('group', { name: 'Scheduled tasks' })
      const ids = tasks.getByLabel('Authorized IDs (comma-separated)')
      await ids.fill('task-one, task-two')
      await tasks.getByLabel('All current and future items').check()
      await tasks.getByLabel('All current and future items').uncheck()
      assert.equal(await ids.inputValue(), 'task-one, task-two')
      await tasks.getByLabel('All current and future items').check()
      await button('Save').click()
      assert.deepEqual(await complete('api-scopes', { data: { ...app, resources } }), {
        appId: app.appId,
        scopes: app.scopes,
        resources,
      })
      await button('Edit permissions').click()
      await button('Save').click()
      assert.deepEqual(await complete('api-scopes', { data: { ...app, resources } }), {
        appId: app.appId,
        scopes: app.scopes,
      })
      await add()
      await page.getByLabel('Application ID', { exact: true }).fill('new-client')
      await page.getByLabel('Application name').fill('New')
      const taskAccess = page.getByLabel('Read tasks', { exact: true })
      await taskAccess.check()
      await tasks.getByLabel('All current and future items').check()
      await action('changed', { kind: 'activation', id: 'scheduled-tasks', enabled: false })
      await tasks.waitFor({ state: 'detached' })
      await list(true, false)
      assert.equal(await taskAccess.count(), 0)
      await page.getByLabel('Invoke operation', { exact: true }).check()
      await button('Issue token').click()
      assert.deepEqual(await complete('api-issue', { failure: 'fixture' }), {
        appId: 'new-client',
        name: 'New',
        scopes: ['feature-operations:invoke'],
        resources: {},
      })
      await button('Cancel').click()
      await button('Edit permissions').click()
      assert.equal(await tasks.count(), 0)
      await button('Save').click()
      const retained = await complete('api-scopes', { data: { ...app, resources } })
      assert.deepEqual(retained.scopes.sort(), [...app.scopes].sort())
      assert.equal(retained.resources, undefined)
      await button('Rotate token').click()
      await action('changeAccount', 'account-b')
      assert.deepEqual(await complete('api-issue', { data: { app, token: 'late-old-account' } }), {
        ...app,
        resources,
      })
      await button('Manage app access').waitFor()
      assert.equal(await page.getByText('Reader', { exact: true }).count(), 0)
      assert.equal(await page.getByText('late-old-account').count(), 0)
      await manage()
      await complete('api-list', { data: { catalog, endpoint, apps: [app] } })
      await button('Rotate token').click()
      await complete('api-issue', { failure: 'fixture-sensitive-receipt' })
      assert.deepEqual((await action('snapshot')).notices.at(-1), {
        title: 'Could not complete the authorization request.',
      })
      assert.equal(await page.getByText('fixture-sensitive-receipt').count(), 0)
      await button('Rotate token').click()
      await complete('api-issue', { data: { app, token: 'rotate-once' } })
      await page.getByText('rotate-once').waitFor()
      await action('changed', { kind: 'activation', id: 'mcp-server', enabled: false })
      await page.getByText('rotate-once').waitFor({ state: 'detached' })
      await list(false)
      await manage()
      await complete('api-list', { data: { catalog, endpoint: null, apps: [app] } })
      assert.equal(await button('Authorize application').count(), 0)
      assert.equal(await button('Edit permissions').count(), 0)
      assert.equal(await button('Rotate token').count(), 0)
      await button('Revoke access').click()
      assert.equal(await complete('api-revoke', { data: true }), app.appId)
      await page.getByText('No authorized applications.').waitFor()
      assert.deepEqual(errors, [])
    }
  )
})
