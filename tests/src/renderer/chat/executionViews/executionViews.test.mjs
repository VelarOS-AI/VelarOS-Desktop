// 用途：在真实会话面板中检查子 Agent、定时任务和任务支线共用执行行与调试开关。
import tailwindcss from '@tailwindcss/vite'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/chat/executionViews/index.html'
const boundaryModules = {
  '@/hooks/app/provider/appConfigContexts': `
    import { useContext } from 'react'
    export const useRendererPreferences = () => useContext(window.preferences)
  `,
  '@/runtime/conversation/desktopConversationActionPort':
    'export { emptyConversationActionPort as desktopConversationActionPort } from "@velaros-ai/ui/conversation"',
  '@/runtime/conversation/desktopConversationBlockHooks':
    'export { emptyConversationBlockHooks as desktopConversationBlockHooks } from "@velaros-ai/ui/conversation"',
  '@/runtime/conversation/desktopConversationRenderSlots': `
    import { createElement } from 'react'
    import { createConversationRenderSlots } from '@velaros-ai/ui/conversation'
    import { WorkerThreadPanel } from '@/components/chat/conversation/worker-threads/WorkerThreadPanel'
    export const desktopConversationRenderSlots = createConversationRenderSlots({
      workerThreadPanel: props => createElement(WorkerThreadPanel, props),
    })
  `,
  '@/features/features/useFeatureCatalog': 'export const useFeatureEnabled = () => false',
  '@/features/agentSurface/hooks/useWorkerThreadDetail':
    'export const useWorkerThreadDetail = (_, thread) => ({ thread, loading: false })',
  '@/hooks/debug/useDebugTurnTrace':
    'export const useDebugTurnTrace = ({ branch }) => window.traceFor(branch)',
  '@/hooks/debug/useDebugTurnDetail': 'export const useDebugTurnDetail = () => ({})',
}

test('worker and scheduled conversations follow the same debug setting and hide details until clicked', {
  timeout: 90000,
}, async () => {
  await withRendererBrowser(
    { fixturePath, boundaryModules, plugins: [tailwindcss()] },
    async ({ page, url, errors }) => {
      await page.goto(url)
      const worker = page.locator('#worker')
      const task = page.locator('#task')
      assert.doesNotMatch(await worker.innerText(), /agent-failure/)
      await worker.locator('summary').first().click()
      await worker
        .getByText(/agent-failure/)
        .first()
        .waitFor()
      assert.equal((await worker.innerText()).split('agent-failure').length - 1, 1)
      for (const view of [worker, task]) {
        await view.locator('[data-slot="tool-activity-disclosure"] > button').first().click()
        const nested = view.locator(
          '[data-slot="tool-activity-disclosure"] [data-slot="tool-activity-disclosure"] > button'
        )
        if (view === task) await nested.first().click()
      }
      const rows = page.locator('[data-slot="script-execution"]')
      await rows.nth(1).waitFor()
      for (const debug of [false, true]) {
        if (debug) await page.locator('#debug').click()
        for (const row of await rows.all()) {
          assert.equal(await row.getAttribute('data-execution-debug'), debug ? 'true' : null)
          assert.doesNotMatch(await row.textContent(), /write EPIPE|source-demo|output-demo/)
        }
      }
      for (const row of await rows.all()) {
        await row.locator('button').first().click()
        for (const pattern of [/write EPIPE/, /source-demo/, /output-demo/])
          assert.match(await row.textContent(), pattern)
      }
      await task.locator('summary').filter({ hasText: '查看支线' }).click()
      await task.locator('[data-slot="tool-activity-disclosure"] > button').first().click()
      const branch = task.locator('[data-slot="script-execution"]')
      assert.match(await branch.innerText(), /支线检查/)
      assert.equal(await branch.getAttribute('data-execution-debug'), 'true')
      await page.locator('#debug').click()
      assert.equal(await branch.getAttribute('data-execution-debug'), null)
      assert.deepEqual(errors, [])
    }
  )
})
