import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { env, readVelarOSDeploymentConfiguration } from './EnvSchema'

const DeploymentEnvKeys = [
  'VELAROS_WEBSITE_URL',
  'VELAROS_CLOUD_URL',
  'VELAROS_SUPPORT_EMAIL',
] as const

function withDeploymentEnv(
  values: Partial<Record<(typeof DeploymentEnvKeys)[number], string | undefined>>,
  run: () => void
): void {
  const original = Object.fromEntries(DeploymentEnvKeys.map((key) => [key, process.env[key]]))
  try {
    for (const key of DeploymentEnvKeys) {
      const value = values[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    run()
  } finally {
    for (const key of DeploymentEnvKeys) {
      const value = original[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

void describe('main process environment', () => {
  void test('uses the production VelarOS Cloud endpoint when no override is configured', () => {
    withDeploymentEnv({}, () => {
      assert.equal(env.VELAROS_WEBSITE_URL, 'https://velaros.cn')
      assert.equal(env.VELAROS_CLOUD_URL, 'https://velaros.cn/api')
      assert.equal(env.VELAROS_SUPPORT_EMAIL, 'support@velaros.cn')
    })
  })

  void test('derives the API base from the selected international website', () => {
    withDeploymentEnv(
      {
        VELAROS_WEBSITE_URL: ' https://global.velaros.cn/ ',
        VELAROS_CLOUD_URL: '   ',
      },
      () => {
        assert.deepEqual(readVelarOSDeploymentConfiguration(), {
          websiteOrigin: 'https://global.velaros.cn',
          cloudBaseUrl: 'https://global.velaros.cn/api',
          supportEmail: 'support@velaros.cn',
        })
      }
    )
  })

  void test('allows an explicit API service and local development URLs', () => {
    withDeploymentEnv(
      {
        VELAROS_WEBSITE_URL: 'http://localhost:5173',
        VELAROS_CLOUD_URL: '  http://127.0.0.1:4410/  ',
        VELAROS_SUPPORT_EMAIL: 'support@example.test',
      },
      () => {
        assert.equal(env.VELAROS_WEBSITE_URL, 'http://localhost:5173')
        assert.equal(env.VELAROS_CLOUD_URL, 'http://127.0.0.1:4410')
      }
    )
  })

  void test('derives future international support email while allowing an explicit override', () => {
    withDeploymentEnv({ VELAROS_WEBSITE_URL: 'https://velaros.ai' }, () => {
      assert.equal(env.VELAROS_SUPPORT_EMAIL, 'support@velaros.ai')
    })
    withDeploymentEnv({ VELAROS_SUPPORT_EMAIL: ' Help@VelarOS.ai ' }, () => {
      assert.equal(env.VELAROS_SUPPORT_EMAIL, 'help@velaros.ai')
    })
  })

  void test('rejects non-HTTPS public website configuration', () => {
    withDeploymentEnv({ VELAROS_WEBSITE_URL: 'http://velaros.ai' }, () => {
      assert.throws(() => readVelarOSDeploymentConfiguration(), /必须使用 HTTPS/u)
    })
  })
})
