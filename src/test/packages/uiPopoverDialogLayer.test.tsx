/**
 * @test-meta
 * title: UI popover dialog layer
 * summary: packages/ui：Popover 在 Dialog 内打开时应挂载到 dialog content 层，避免 modal outside interaction 拦截点击。
 * area: packages
 */
import assert from 'node:assert/strict'
import { useState, type ReactElement } from 'react'

import { afterEach, test } from 'bun:test'

import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '../../../packages/ui/src/primitives/overlays/Popover'

import { installDomTestEnvironment } from '../support/reactDom'

const { cleanup, fireEvent, render, waitFor } = await installDomTestEnvironment()

afterEach(cleanup)

function DialogHostedPopover(): ReactElement {
  const [open, setOpen] = useState(false)

  return (
    <div data-slot="dialog-content">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <button type="button" onClick={() => setOpen(true)}>
            Open popover
          </button>
        </PopoverAnchor>
        <PopoverContent>
          <button type="button">Popover action</button>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function SettingsPanelHostedPopover(): ReactElement {
  const [open, setOpen] = useState(false)

  return (
    <div data-slot="settings-panel-dialog">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <button type="button" onClick={() => setOpen(true)}>
            Open settings popover
          </button>
        </PopoverAnchor>
        <PopoverContent>
          <button type="button">Settings popover action</button>
        </PopoverContent>
      </Popover>
    </div>
  )
}

test('popover content opened from a dialog stays inside the dialog interaction layer', async () => {
  const view = render(<DialogHostedPopover />)

  fireEvent.click(view.getByText('Open popover'))

  await waitFor(() => {
    assert.ok(document.querySelector('[data-slot="popover-content"]'))
  })

  const dialogContent = document.querySelector('[data-slot="dialog-content"]')
  const popoverContent = document.querySelector('[data-slot="popover-content"]')

  assert.ok(dialogContent)
  assert.ok(popoverContent)
  assert.equal(dialogContent.contains(popoverContent), true)
})

test('popover content opened from a settings panel stays inside the modal interaction layer', async () => {
  const view = render(<SettingsPanelHostedPopover />)

  fireEvent.click(view.getByText('Open settings popover'))

  await waitFor(() => {
    assert.ok(document.querySelector('[data-slot="popover-content"]'))
  })

  const settingsPanel = document.querySelector('[data-slot="settings-panel-dialog"]')
  const popoverContent = document.querySelector('[data-slot="popover-content"]')

  assert.ok(settingsPanel)
  assert.ok(popoverContent)
  assert.equal(settingsPanel.contains(popoverContent), true)
})
