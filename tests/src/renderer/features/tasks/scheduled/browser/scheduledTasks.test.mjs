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
      await button('New task', page.locator('main header')).click()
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
      await row.getByText('Release gate').click()
      await side.getByText('Review the rollback requirement.').waitFor()
      await side.getByText('No runs yet.').waitFor()
      assert.equal(await dialog.count(), 0)
      await button('Close task details').click()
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
      const chat = side.locator('[data-tour-id="chat-conversation"]')
      const history = side.getByRole('navigation', { name: 'Run history' })
      await chat.getByText('Review the rollback requirement.').waitFor()
      const info = side.getByRole('button', { name: /Task information/ })
      await side.getByText('Schedule', { exact: true }).waitFor()
      const historyBox = await history.boundingBox()
      const chatBox = await chat.boundingBox()
      assert(historyBox.x + historyBox.width <= chatBox.x)
      await info.click()
      assert.equal(await side.getByText('Review the rollback requirement.').count(), 1)
      await info.click()
      assert.equal(await side.getByText('Review the rollback requirement.').count(), 2)
      assert.equal(await side.getByRole('textbox').count(), 0)
      assert.equal(await side.getByRole('tab').count(), 0)
      await side.getByText(/readOwner$/).waitFor()
      await side.getByText(/reviewOwnership$/).click()
      const script = chat.locator('[data-slot="script-execution"]')
      await script.getByRole('button', { name: /reviewOwnership/ }).click()
      await chat.getByText('Ownership checked').waitFor()
      await history.getByRole('button', { name: /Trial/ }).click()
      await chat.getByText('Trial passed. The workflow is ready.').waitFor()
      assert.equal(await button('Stop', side).count(), 0)
      await history.getByRole('button', { name: /Manual/ }).click()
      await chat.getByText(/^Running · project · reviewOwnership$/).waitFor()
      await button('Expand task details').click()
      await button('Restore task details').click()
      assert.equal(await button('Stop', side).innerText(), '')
      await button('Stop', side).click()
      await row.getByText('Cancelled').waitFor()
      await history.getByRole('button', { name: /Trial/ }).click()
      await chat.getByText(/^Processed/).click()
      await chat.getByText(/Completed operations/).click()
      await script.getByRole('button', { name: /readChecklist/ }).click()
      await side.getByText('Full checklist result').waitFor()
      await side.getByText('Trial passed. The workflow is ready.').waitFor()
      await history.getByRole('button', { name: /Manual/ }).click()
      await history
        .getByRole('button', { name: /Manual/ })
        .and(side.locator('[aria-current=true]'))
        .waitFor()
      assert.equal(await side.getByText('Trial passed. The workflow is ready.').count(), 0)
      await button('Close task details').click()
      await button('Run history', row).click()
      await history
        .getByRole('button', { name: /Manual/ })
        .and(side.locator('[aria-current=true]'))
        .waitFor()
      await button('Workflow v1', side).click()
      await side.getByText('Read the checklist.').waitFor()
      assert.equal(await button('Enable task', side).count(), 0)
      await history.getByRole('button', { name: /Trial/ }).click()
      await chat.getByText('Trial passed. The workflow is ready.').waitFor()
      await button('Edit task', side).click()
      await dialog.getByLabel('Task prompt').fill('New content')
      await button('Save', dialog).click()
      await button('Run trial', row).waitFor()
      await button('Run history', row).click()
      await chat.getByText('Review the rollback requirement.').waitFor()
      assert.equal(await chat.getByText('New content').count(), 0)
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
