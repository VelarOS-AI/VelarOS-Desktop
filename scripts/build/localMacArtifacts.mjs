// 用途：在独立目录中生成 macOS arm64 本机 ad-hoc 验收包，签名后复核 ASAR 与 Fuses。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { assertNativePackageHost } from './assertNativePackageHost.mjs'
import { verifyMacAsarAndFuses } from './releaseSecurity.mjs'
import { withNativePackageInputs } from './runElectronBuilder.mjs'

const exec = promisify(execFile)
const repository = resolve(import.meta.dirname, '../..')

export function localMacConfig(base, output, edition, dmg) {
  const config = structuredClone(base)
  config.directories.output = join(output, edition.toLowerCase())
  config.afterSign = './scripts/build/localMacArtifacts.mjs'
  const name = `VelarOS-${edition}-\${version}-\${arch}-local-adhoc.\${ext}`
  Object.assign(config.mac, {
    artifactName: name,
    target: dmg && edition !== 'Core' ? ['zip', 'dmg'] : ['zip'],
    identity: '-',
    entitlements: config.mac.entitlementsInherit,
    preAutoEntitlements: false,
    notarize: false,
  })
  delete config.mac.provisioningProfile
  config.dmg.artifactName = name
  config.dmg.sign = false
  return config
}

export async function verifyLocalMacSignature(app) {
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
  const { stderr } = await exec('/usr/bin/codesign', ['-dv', '--verbose=4', app])
  assert.match(stderr, /^Identifier=com\.velaros\.desktop$/mu)
  assert.match(stderr, /^Signature=adhoc$/mu)
  assert.match(stderr, /flags=.*runtime/u)
  const { stdout } = await exec('/usr/bin/codesign', ['-d', '--entitlements', '-', app])
  assert.match(stdout, /com\.apple\.security\.cs\.allow-jit/u)
  assert.doesNotMatch(stdout, /keychain-access-groups/u)
  await verifyMacAsarAndFuses(app)
}

export async function afterSign(context) {
  await verifyLocalMacSignature(join(context.appOutDir, 'VelarOS.app'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assertNativePackageHost('darwin')
  const args = process.argv.slice(2)
  assert(args.length === 0 || (args.length === 1 && args[0] === '--dmg'), '只接受 --dmg')
  const { version } = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'))
  const parent = join(repository, 'artifacts/local-mac')
  await mkdir(parent, { recursive: true })
  const output = await mkdtemp(join(parent, `adhoc-${version}-`))
  console.log(`macOS 本机验收目录 ${output}`)
  await withNativePackageInputs(async (pack) => {
    const seeds = new Set()
    for (const edition of ['Lite', 'Pro', 'Core']) {
      seeds.add(
        await pack(
          '--mac',
          edition === 'Lite' ? 'lite' : 'pro',
          edition === 'Core',
          (config) => localMacConfig(config, output, edition, args.includes('--dmg')),
          { signMac: false }
        )
      )
    }
    assert.equal(seeds.size, 1, '完整包与共享核心的 Node/npm seed 不同')
  })
}
