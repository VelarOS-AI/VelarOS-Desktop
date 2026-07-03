/**
 * @test-meta
 * title: UI calendar date picker popover
 * summary: packages/ui：CalendarDatePicker 在设置面板弹窗内打开时仍应挂载在 modal interaction layer 内，并能选择日期。
 * area: packages
 */
import assert from 'node:assert/strict'
import { useState, type ReactElement } from 'react'

import { afterEach, test } from 'bun:test'

import { CalendarDatePicker } from '../../../packages/ui/src/primitives/forms/Calendar'

import { installDomTestEnvironment } from '../support/reactDom'

const { cleanup, fireEvent, render, waitFor } = await installDomTestEnvironment()

afterEach(cleanup)

function SettingsPanelHostedCalendarDatePicker(): ReactElement {
  const [value, setValue] = useState<Nullable<string>>('2026-07-03')

  return (
    <div data-slot="settings-panel-dialog">
      <CalendarDatePicker value={value} ariaLabel="Start date" onChange={setValue} />
      <output aria-label="Selected date">{value}</output>
    </div>
  )
}

function getCalendarDayButton(day: string): HTMLButtonElement {
  const popoverContent = document.querySelector('.velar-calendar-date-picker-popover')
  assert.ok(popoverContent)

  const dayButton = Array.from(
    popoverContent.querySelectorAll<HTMLButtonElement>('.velar-calendar-day-button')
  ).find((button) => button.textContent?.trim() === day)

  assert.ok(dayButton)
  return dayButton
}

test('CalendarDatePicker remains interactive inside a settings panel modal layer', async () => {
  const view = render(<SettingsPanelHostedCalendarDatePicker />)

  fireEvent.click(view.getByRole('button', { name: 'Start date' }))

  await waitFor(() => {
    assert.ok(document.querySelector('.velar-calendar-date-picker-popover'))
  })

  const settingsPanel = document.querySelector('[data-slot="settings-panel-dialog"]')
  const popoverContent = document.querySelector('.velar-calendar-date-picker-popover')
  const dayButton = getCalendarDayButton('4')

  assert.ok(settingsPanel)
  assert.ok(popoverContent)
  assert.equal(settingsPanel.contains(popoverContent), true)

  fireEvent.pointerDown(dayButton)
  fireEvent.click(dayButton)

  await waitFor(() => {
    assert.equal(view.getByLabelText('Selected date').textContent, '2026-07-04')
  })
})
