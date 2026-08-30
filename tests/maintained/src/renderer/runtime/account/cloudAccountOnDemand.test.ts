import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

const readSource = (path: string): string =>
  readFileSync(new URL(`../../../../../../${path}`, import.meta.url), 'utf8')

void describe('Desktop on-demand cloud account', () => {
  void test('launches the app shell without a global authentication gate', () => {
    const rootRuntime = readSource('src/renderer/src/runtime/RootRuntime.tsx')
    assert.doesNotMatch(rootRuntime, /CloudAuthenticationGate/u)
    assert.match(rootRuntime, /<StartupSequence\s*\/>/u)
  })

  void test('requests VelarOS login only for the built-in chat provider', () => {
    const submission = readSource(
      'src/renderer/src/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftQueueSubmission.ts'
    )
    assert.match(submission, /if \(!engineSession\.active && !\(await requestSignIn\(\)\)\)/u)
  })
})
