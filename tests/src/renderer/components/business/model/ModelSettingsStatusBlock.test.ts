import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { ModelSettingsStatusBlock } from '@/components/business/model/ModelSettingsStatusBlock'

void test('a configuration loading error is visible before any save has occurred', () => {
  const markup = renderToStaticMarkup(
    createElement(ModelSettingsStatusBlock, {
      saveState: { status: 'idle' },
      errorMessage: 'Configuration could not be loaded.',
    })
  )
  assert.match(markup, /Configuration could not be loaded\./)
})
