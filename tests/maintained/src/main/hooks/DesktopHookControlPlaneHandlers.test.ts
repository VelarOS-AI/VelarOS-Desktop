import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { redactControlPlaneConfig } from '../../../../../src/main/hooks/ControlPlaneConfigRedaction'

void describe('Desktop hook control-plane config redaction', () => {
  void test('keeps configuration shape while removing nested credentials', () => {
    const redacted = redactControlPlaneConfig({
      provider: 'gateway',
      apiKey: 'sk-this-is-a-real-looking-secret',
      emptyToken: '',
      baseURL: 'https://example.test/v1',
      project: { privateKeyPath: '/tmp/signing.pem' },
      mcpServers: [
        {
          name: 'demo',
          env: {
            OPENAI_API_KEY: 'secret-from-env',
            LOG_LEVEL: 'debug',
          },
          args: ['--token=hidden-value', '--endpoint', 'https://example.test'],
        },
      ],
    })

    assert.deepEqual(redacted, {
      provider: 'gateway',
      apiKey: '[configured]',
      emptyToken: '',
      baseURL: 'https://example.test/v1',
      project: { privateKeyPath: '/tmp/signing.pem' },
      mcpServers: [
        {
          name: 'demo',
          env: {
            OPENAI_API_KEY: '[configured]',
            LOG_LEVEL: 'debug',
          },
          args: ['--token=[configured]', '--endpoint', 'https://example.test'],
        },
      ],
    })
  })

  void test('redacts bearer credentials embedded in otherwise ordinary strings', () => {
    assert.equal(
      redactControlPlaneConfig('Authorization: Bearer secret-value'),
      'Authorization: Bearer [configured]'
    )
  })
})
