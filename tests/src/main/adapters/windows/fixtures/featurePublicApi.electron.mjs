import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import JSZip from 'jszip'
import {callTool} from '../../publicApi/publicApiFixture.ts'

import { FeatureActionSandbox } from '@main/adapters/windows/FeatureActionSandbox'
import { FeaturePublishedOperations } from '@main/application/services/FeaturePublishedOperations'
import { assemblePublicApi } from '@main/bootstrap/assembly/PublicApiAssembly'

/** 受控作者归档、生产授权装配、真实回环 HTTP 与 Chromium Worker 使用同一真实安装代次。 */
export async function verifyFeaturePublicApi(root, features, distribution) {
  const id = '@example/report-tools'
  const manifest = { schemaVersion: 2, id, name: 'Reports', description: 'Count report pages.', version: '1.0.0', hostApi: '^1.0.0',
    runtime: { modules: [{ module: 'feature:reports', entry: 'provider.mjs', contract: 'provider.d.ts' }] },
    contributes: { api: [{ id: 'summary', label: 'Summary', call: { module: 'feature:reports', operation: 'summarize' } }] } }
  const zip = new JSZip()
  zip.file('feature.json', JSON.stringify(manifest))
  zip.file('provider.d.ts', '/** @OperationEffect none */\nexport function summarize(input: { entries: string[] }): { count: number; first: string }')
  zip.file('provider.mjs', 'export function summarize({entries}) { return {count: entries.length, first: entries[0] ?? ""} }')
  const bytes = await zip.generateAsync({ type: 'nodebuffer' })
  const authorOperations = new FeaturePublishedOperations(features, new FeatureActionSandbox())
  const localZip = join(root, 'reports-local.zip')
  await writeFile(localZip, bytes)
  await features.install({ requestId: randomUUID(), path: localZip })
  assert.equal(authorOperations.list().length, 0)
  await features.remove(id)
  const target = { file: 'reports.zip', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  distribution.getPluginManifest = async () => ({ baseUrl: 'https://example.invalid', value: { plugins: {}, authorFeatures: { [id]: { version: manifest.version, name: manifest.name, description: manifest.description, platforms: { [`${process.platform}-${process.arch}`]: target } } } } })
  distribution.fetchPluginArtifact = async () => new Response(bytes)
  await features.refreshDistributions()
  await features.install({ requestId: randomUUID(), distributionId: id })
  await features.setEnabled('mcp-server', true)
  const { publicApi, publicApiGrants } = assemblePublicApi({ grantsPath: join(root, 'http-grants.json'), resourceRoot: root, getAccountSession: () => ({ accountId: 'fixture', sessionFamilyId: 'local' }), featureAccess: features, scheduledTasks: { list: () => [], ownsTask: () => false }, authorOperations, port: 0 })
  const endpoint = await publicApi.start()
  try {
    const resource = publicApi.catalog.resources.find((entry) => entry.key === 'feature-operations')
    const choice = resource.options.find((option) => option.identity.featureId === id)
    assert.equal(choice.identity.operation, 'summary')
    assert.equal(resource.allowAll, false)
    const { token } = publicApiGrants.issue({ appId: 'publisher-test', name: 'Reports client', scopes: ['feature-operations:invoke', 'capabilities:read'], resources: { 'feature-operations': [choice.id] } })
    const invoke = (input) => callTool(endpoint,'velaros_invoke_feature',{token},{id:choice.id,input})
    const response=await invoke({entries:['one','two','three']})
    assert.deepEqual(response.value,{count:3,first:'one'},response.body)
    assert.equal((await invoke({entries:123})).error,'VALIDATION')
    await features.setEnabled(id, false)
    assert.equal((await invoke({ entries: [] })).error, 'PERMISSION')
    await features.setEnabled(id, true)
    await features.remove(id)
    await features.install({ requestId: randomUUID(), distributionId: id })
    assert.equal((await invoke({ entries: [] })).error, 'PERMISSION')
  } finally { await publicApi.stop() }
}
