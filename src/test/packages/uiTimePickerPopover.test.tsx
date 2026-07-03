/**
 * @test-meta
 * title: UI time picker popover
 * summary: packages/ui：TimePicker 使用自定义 Popover 选择小时和分钟，不依赖浏览器原生 time 下拉面板。
 * area: packages
 */
import assert from 'node:assert/strict'
import { useState, type ReactElement } from 'react'

import { afterEach, test } from 'bun:test'

import { TimePicker } from '../../../packages/ui/src/primitives/forms/TimePicker'

import { installDomTestEnvironment } from '../support/reactDom'

const { cleanup, fireEvent, render, waitFor } = await installDomTestEnvironment()

afterEach(cleanup)

function SettingsPanelHostedTimePicker(): ReactElement {
  const [value, setValue] = useState('09:00')

  return (
    <div data-slot="settings-panel-dialog">
      <TimePicker value={value} aria-label="Start time" onChange={setValue} />
      <output aria-label="Selected time">{value}</output>
    </div>
  )
}

test('TimePicker opens a custom hour and minute popover', async () => {
  let value = '09:00'
  const view = render(
    <TimePicker
      value={value}
      aria-label="Start time"
      onChange={(nextValue) => {
        value = nextValue
      }}
    />
  )

  fireEvent.click(view.getByRole('button', { name: 'Start time' }))

  await waitFor(() => {
    assert.ok(document.querySelector('.velar-time-picker-popover'))
  })

  fireEvent.click(view.getByRole('option', { name: '10 hour' }))
  assert.equal(value, '10:00')

  fireEvent.click(view.getByRole('option', { name: '15 minute' }))
  assert.equal(value, '09:15')
})

test('TimePicker remains interactive inside a settings panel modal layer', async () => {
  const view = render(<SettingsPanelHostedTimePicker />)

  fireEvent.click(view.getByRole('button', { name: 'Start time' }))

  await waitFor(() => {
    assert.ok(document.querySelector('.velar-time-picker-popover'))
  })

  const settingsPanel = document.querySelector('[data-slot="settings-panel-dialog"]')
  const popoverContent = document.querySelector('.velar-time-picker-popover')
  const hourOption = view.getByRole('option', { name: '10 hour' })

  assert.ok(settingsPanel)
  assert.ok(popoverContent)
  assert.equal(settingsPanel.contains(popoverContent), true)

  fireEvent.pointerDown(hourOption)
  fireEvent.click(hourOption)

  await waitFor(() => {
    assert.equal(view.getByLabelText('Selected time').textContent, '10:00')
  })
})
