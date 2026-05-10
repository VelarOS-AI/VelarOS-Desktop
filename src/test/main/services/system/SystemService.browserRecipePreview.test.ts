import assert from 'node:assert/strict'
import { test } from 'bun:test'
import {
  assertSameBrowserOrigin,
  buildRecipeSkeletonPreview,
  normalizeBrowserRecipePath,
} from '../../../../main/services/system/BrowserRecipePreviewHelper'

test('normalizeBrowserRecipePath only accepts current-site recipe json paths', () => {
  assert.equal(normalizeBrowserRecipePath('recipes/login.json'), 'recipes/login.json')
  assert.equal(normalizeBrowserRecipePath('/recipes/login.json'), 'recipes/login.json')
  assert.throws(() => normalizeBrowserRecipePath('pages/login.json'), /recipes/)
  assert.throws(() => normalizeBrowserRecipePath('recipes/../other.json'), /recipes/)
  assert.throws(() => normalizeBrowserRecipePath('recipes/login.txt'), /recipes/)
})

test('buildRecipeSkeletonPreview extracts safe recipe metadata', () => {
  const preview = buildRecipeSkeletonPreview(
    'recipes/login.json',
    JSON.stringify({
      version: 1,
      url: 'https://example.com/login',
      title: 'Login',
      summary: 'Login flow',
      inputs: [
        {
          name: 'email',
          label: 'Email',
          type: 'email',
          required: true,
        },
        {
          name: 'remember',
          label: 'Remember me',
          type: 'checkbox',
          required: false,
        },
      ],
      suggestedSteps: [{ id: 'fill-email' }, { id: 'submit' }],
      generatedAt: 12,
    })
  )

  assert.equal(preview.path, 'recipes/login.json')
  assert.equal(preview.stepCount, 2)
  assert.deepEqual(preview.requiredInputNames, ['email'])
  assert.deepEqual(preview.optionalInputNames, ['remember'])
})

test('assertSameBrowserOrigin rejects cross-site recipe previews', () => {
  assert.doesNotThrow(() =>
    assertSameBrowserOrigin('https://example.com/a', 'https://example.com/b')
  )
  assert.throws(
    () => assertSameBrowserOrigin('https://other.example/a', 'https://example.com/b'),
    /当前网站/
  )
})
