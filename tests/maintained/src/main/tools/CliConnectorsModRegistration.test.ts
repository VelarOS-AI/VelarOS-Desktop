import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { AgentModLoader } from '@velaros-ai/agent'
import { parseAgentModManifest } from '@velaros-ai/agent/protocol'

import {
  CliConnectorsModId,
  createCliConnectorsBundledModDefinition,
} from '../../../../../src/mods/cli-connectors'
import { assertCliConnectorsModActive } from '../../../../../src/mods/cli-connectors/main/availability'
void describe('CLI Connectors Mod registration', () => {
  void test('declares and binds GitHub, Lark, and Gmail tools through the Mod surface', () => {
    const definition = createCliConnectorsBundledModDefinition()
    const parsed = parseAgentModManifest(definition.manifest, { origin: definition.specifier })

    assert.equal(parsed.ok, true)
    assert.equal(definition.id, CliConnectorsModId)
    assert.deepEqual(definition.manifest.permissions, ['process:exec', 'network'])
    assert.deepEqual(definition.manifest.requiredAxes, ['tools'])
    assert.deepEqual(definition.manifest.contributes.tools.map(({ name }) => name).sort(), [
      'cli.github:run',
      'cli.gmail:run',
      'cli.lark:run',
    ])
    assert.deepEqual(
      definition.manifest.contributes.tools.map(({ name }) => name).sort(),
      Object.keys(definition.bindings.tools).sort()
    )
    const mainContributionSource = readFileSync(
      new URL('../../../../../src/mods/cli-connectors/main/contribution.ts', import.meta.url),
      'utf8'
    )
    assert.match(mainContributionSource, /id:\s*['"]cli-connectors\.runtime['"]/u)
    assert.match(mainContributionSource, /modService\.isModActive\(CliConnectorsModId\)/u)
  })

  void test('removes CLI tools from the Loader surface when the Mod is deactivated', () => {
    const definition = createCliConnectorsBundledModDefinition()
    const loader = new AgentModLoader({
      host: {
        hostId: 'desktop-cli-connectors-test',
        velarosVersion: '1.0.0',
        agentApiVersion: '1.0.0',
        supportedAxes: ['tools'],
        allowedTrustLevels: ['bundled-official'],
      },
    })

    const report = loader.load([
      {
        source: 'bundled',
        origin: definition.specifier,
        manifest: definition.manifest,
        bindings: definition.bindings,
      },
    ])
    assert.deepEqual(report.rejected, [])
    assert.deepEqual(
      loader
        .snapshot()
        .tools.map((record) => record.key)
        .sort(),
      ['cli.github:run', 'cli.gmail:run', 'cli.lark:run']
    )

    assert.equal(loader.deactivate(CliConnectorsModId), true)
    assert.deepEqual(loader.snapshot().tools, [])
  })

  void test('fails closed when a stale CLI settings caller reaches main after Mod shutdown', () => {
    assert.doesNotThrow(() => assertCliConnectorsModActive(true))
    assert.throws(() => assertCliConnectorsModActive(false), /CLI Connectors Mod 当前未启用/u)
  })

  void test('keeps marketplace runtime and settings implementation out of Host', () => {
    const desktopIpcSource = readFileSync(
      new URL('../../../../../src/main/desktop/Ipc.ts', import.meta.url),
      'utf8'
    )
    const builtinSettingsSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/components/settings/registry/builtinSettingsContributions.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const hostPortSource = readFileSync(
      new URL('../../../../../src/main/ports/cli/index.ts', import.meta.url),
      'utf8'
    )

    assert.doesNotMatch(desktopIpcSource, /CliConnectorService|registerCliConnectorIpc/u)
    assert.doesNotMatch(builtinSettingsSource, /CliConnectorMarketplacePanel|builtin\.connectors/u)
    assert.doesNotMatch(
      hostPortSource,
      /DEFAULT_CLI_CONNECTORS|CliConnectorService|CliConnectorRegistry|buildCliConnectorTools/u
    )
    assert.match(hostPortSource, /probeCliConnector/u)
    assert.match(hostPortSource, /runCliCommand/u)
  })
})
