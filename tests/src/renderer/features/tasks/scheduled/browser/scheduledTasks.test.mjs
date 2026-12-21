// 用途：通过真实弹窗、选择器和工作台侧栏验证定时任务完整交互。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import tailwindcss from '@tailwindcss/vite'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

test('scheduled tasks review a trial before enabling, show live execution and reopen historical turns', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/tasks/scheduled/browser/index.html',
      plugins: [tailwindcss()],
      boundaryModules: {
        '@/ipc': `export const rendererIpc = {
        chat:{getDebugTrace: request => window.scheduledTaskProof.trace(request)},
        scheduledTasks: {
          list: () => window.scheduledTaskProof.list(),
          command: command => window.scheduledTaskProof.command(command),
          onChanged: listener => window.scheduledTaskProof.subscribe(listener),
        } }`,
      },
    },
    async ({ page, url, errors }) => {
      await page.goto(url)
      const button = (name, root = page) => root.getByRole('button', { name, exact: true })
      const dialog = page.getByRole('dialog')
      const row = page.getByRole('article')
      const side = page.getByRole('region', { name: 'Release gate' })
      await button('New task').click()
      await dialog.getByLabel('Name', { exact: true }).fill('Release gate')
      await dialog.getByLabel('Task prompt').fill('Review the rollback requirement.')
      await button('Weekly', dialog).click()
      await dialog
        .locator('[aria-pressed="false"]')
        .filter({ hasText: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/ })
        .first()
        .click()
      await button('Choose date', dialog).click()
      await page.getByRole('grid').waitFor()
      await page.keyboard.press('Escape')
      await button('Choose time', dialog).click()
      await page.getByRole('option', { name: '21 hour', exact: true }).click()
      await page.getByRole('option', { name: '47 minute', exact: true }).click()
      await page.keyboard.press('Escape')
      await button('Create task', dialog).click()
      await row.waitFor()
      assert.equal(await row.getByRole('switch').isDisabled(), true)
      assert.doesNotMatch(await row.innerText(), /rollback|Run trial/)
      await button('Run trial', row).click()
      await row.getByText('Ready to enable').waitFor()
      await row.getByRole('switch').click()
      await side.getByText('Read the checklist.').waitFor()
      await button('Enable task', side).click()
      await row.getByText('Enabled').waitFor()
      await row.getByRole('switch').click()
      await row.getByText('Paused').waitFor()
      await row.getByRole('switch').click()
      await row.getByText('Enabled').waitFor()
      await button('Close task details').click()
      await button('Run now', row).click()
      await row.getByText('Running').click()
      await side.getByText('readOwner').waitFor()
      await side.getByText('reviewOwnership').click()
      await side.getByText('Ownership checked').waitFor()
      await button('Expand task details').click()
      await button('Restore task details').click()
      await button('Stop', row).click()
      await row.getByText('Cancelled').waitFor()
      await side.getByRole('combobox').click()
      await page.getByRole('option', { name: /Trial/ }).click()
      await side.getByText('readChecklist').waitFor()
      await side.getByText('Trial passed. The workflow is ready.').waitFor()
      await button('Edit task', row).click()
      await dialog.getByLabel('Task prompt').fill('New content')
      await button('Save', dialog).click()
      await button('Run trial', row).waitFor()
      await button('Delete task', row).click()
      await button('Delete task', dialog).click()
      await page.getByText('No scheduled tasks yet').waitFor()
      const commands = await page.evaluate(() => window.scheduledTaskProof.commands)
      assert.equal(commands[0].draft.enabled, undefined)
      assert.equal(commands[0].draft.schedule.weekdays.length, 2)
      assert.match(commands[0].draft.schedule.start, /T21:47$/)
      assert.deepEqual(
        commands.map((command) => command.action),
        ['save', 'trial', 'enable', 'pause', 'enable', 'run', 'cancel', 'save', 'delete']
      )
      assert.deepEqual(errors, [])
    }
  )
})
