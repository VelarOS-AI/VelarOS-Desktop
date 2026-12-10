import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

test('scheduled task page requires a trial before manual execution', {
  timeout: 25000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/tasks/scheduled/browser/index.html',
      boundaryModules: {
        '@/ipc': `export const rendererIpc = { scheduledTasks: {
        list: (...args) => window.scheduledTaskProof.list(...args),
        command: (...args) => window.scheduledTaskProof.command(...args),
        onChanged: (...args) => window.scheduledTaskProof.subscribe(...args),
      } }`,
        '@/i18n/core/I18nContext':
          'export function useI18n() { return { locale: "en-US", t: key => key } }',
      },
    },
    async ({ page, url, errors }) => {
      await page.goto(url)
      await page.getByText('tasksPage.scheduledEmpty', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'tasksPage.newTask' }).click()
      const form = page.locator('form')
      await form.getByLabel('tasksPage.fieldName').fill('Release gate')
      await form.getByLabel('tasksPage.fieldPrompt').fill('Review the rollback requirement.')
      await form.getByRole('button', { name: 'tasksPage.createTask' }).click()
      await page.getByText('Release gate', { exact: true }).click()
      await page.getByRole('button', { name: 'tasksPage.trialRun' }).click()
      await page.getByText('tasksPage.status.ready', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'tasksPage.runNow' }).click()
      await page.getByRole('button', { name: 'tasksPage.runHistory' }).click()
      await page.waitForFunction(() => window.scheduledTaskProof.commands.length === 3)
      const commands = await page.evaluate(() => window.scheduledTaskProof.commands)
      assert.equal(commands[0].draft.workflow, undefined)
      assert.deepEqual(commands[1], { action: 'trial', id: 'task-1' })
      assert.deepEqual(commands[2], { action: 'run', id: 'task-1' })
      assert.deepEqual(errors, [])
    }
  )
})
