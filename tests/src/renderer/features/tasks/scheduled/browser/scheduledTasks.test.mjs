import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

test(
  'scheduled task page saves its workflow and shows the recorded result',
  { timeout: 25000 },
  async () => {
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
        await page.getByRole('button', { name: 'tasksPage.add' }).click()
        const form = page.getByRole('dialog')
        await form.getByLabel('tasksPage.name').fill('Release gate')
        await form.getByLabel('tasksPage.prompt').fill('Review the rollback requirement.')
        await form.getByLabel('tasksPage.workflowLabel').selectOption('review')
        await form.getByRole('button', { name: 'common.save' }).click()
        await form.waitFor({ state: 'hidden' })
        await page.getByText('Release gate', { exact: true }).click()
        await page.getByRole('button', { name: 'tasksPage.runNow' }).click()
        await page.getByText(/tasksPage.status.completed/u).click()
        await page.getByText('Check passed. The rollback owner is Mei.').waitFor()
        const commands = await page.evaluate(() => window.scheduledTaskProof.commands)
        assert.equal(commands[0].draft.workflow, 'review')
        assert.deepEqual(commands[1], { action: 'run', id: 'task-1' })
        assert.deepEqual(errors, [])
      }
    )
  }
)
