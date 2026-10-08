import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { CloudFeedbackSubmission } from '@velaros/ipc'
import JSZip from 'jszip'

import { AgentFeedbackService } from '../../../../../src/main/application/services/AgentFeedbackService'
import type { AgentFeedbackContext } from '../../../../../src/main/domain/types/FeedbackTypes'

function fixture() {
  const submitted: CloudFeedbackSubmission[] = []
  const effects: string[] = []
  const controller = new AbortController()
  const context: AgentFeedbackContext = {
    signal: controller.signal,
    recordEffect: (effect) => {
      effects.push(effect)
    },
    confirm: async () => {},
  }
  const service = new AgentFeedbackService(
    {
      submitFeedback: async (input) => {
        submitted.push(input)
        return { id: 'feedback-1' }
      },
    },
    {
      appVersion: '1.0.0',
      logs: {
        read: async () => [
          {
            path: 'logs/main.log',
            content: 'Authorization: Bearer secret-token\npath=/Users/alice/work',
          },
        ],
      },
    }
  )
  return { service, submitted, effects, controller, context }
}

void test('feedback confirms sanitized description and evidence before uploading, then returns its receipt', async () => {
  const f = fixture()
  let confirmed = false
  f.context.confirm = async (preview) => {
    assert.equal(f.submitted.length, 0)
    assert.doesNotMatch(preview, /user@example.com|secret-token/)
    assert.match(preview, /logs\/main.log/)
    assert.match(preview, /diagnostics\/environment.json/)
    confirmed = true
  }
  assert.deepEqual(
    await f.service.submit({ message: 'Settings crash for user@example.com' }, f.context),
    { submitted: true, id: 'feedback-1' }
  )
  assert.equal(confirmed, true)
  const zip = await JSZip.loadAsync(f.submitted[0].evidencePackage.bytes)
  const log = await zip.file('logs/main.log')!.async('string')
  assert.doesNotMatch(log, /secret-token|\/Users\/alice/)
  assert.ok(zip.file('redaction-report.json'))
  assert.deepEqual(f.effects, ['none', 'unknown', 'committed'])
})

void test('refusal and cancellation never upload prepared feedback', async () => {
  for (const cancel of [false, true]) {
    const f = fixture()
    f.context.confirm = async () => {
      if (cancel) f.controller.abort()
      else throw new Error('declined')
    }
    await assert.rejects(f.service.submit({ message: 'Reproducible issue' }, f.context))
    assert.equal(f.submitted.length, 0)
    assert.deepEqual(f.effects, ['none'])
  }
})

void test('network failure does not produce a success receipt or automatic resubmission', async () => {
  let calls = 0
  const service = new AgentFeedbackService(
    {
      submitFeedback: async () => {
        calls++
        throw new Error('offline')
      },
    },
    { appVersion: '1', logs: { read: async () => [] } }
  )
  const f = fixture()
  await assert.rejects(service.submit({ message: 'Issue' }, f.context), /offline/)
  assert.equal(calls, 1)
  assert.deepEqual(f.effects, ['none', 'unknown'])
})
