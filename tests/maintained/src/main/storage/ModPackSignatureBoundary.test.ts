/**
 * 签名门的两条边界（S4 / S14）。
 *
 * S4：签名的价值前提是「摘要覆盖全部内容」。`readdir` 不跟随符号链接，链接既不会被遍历也不会
 * 进摘要——放行就等于一个已验签的官方包本地补一条软链后摘要不变、验签照过而内容已变；配上纯词法
 * 的入口路径校验，还顺带一条「包内软链 → 任意本地文件读」。两处都必须钉住失败用例：注释里声称
 * 拦得住的攻击，旁边没有测试就只是一句自我安慰。
 *
 * S14：验签 ≠ 签名体系。差的是吊销、有效期与轮换通道——这里钉住前两者已经生效（第三者见
 * ModSignature.ts 的说明，尚未落地）。
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { DesktopAgentModPackStore } from '../../../../../src/main/storage/kernel/AgentModPackStore'
import {
  BuiltinModSignatureRevocations,
  canonicalizeModSignaturePayload,
  type ModSignatureRevocationList,
  ModSignatureFileName,
  parseModSignatureFile,
  parseModSignatureRevocationList,
  type TrustedModSigningKey,
  verifyModSignature,
} from '../../../../../src/main/storage/kernel/ModSignature'

const ManifestFileName = 'velaros.mod.json'

async function writeSignedClaimingPack(packDirectory: string, modId: string): Promise<void> {
  await mkdir(packDirectory, { recursive: true })
  await writeFile(
    join(packDirectory, ManifestFileName),
    JSON.stringify({
      module: {
        id: modId,
        version: '1.0.0',
        apiVersion: 1,
        provides: [modId],
        requires: [],
        optionalRequires: [],
        permissions: [],
        isolation: 'in-process',
      },
      agent: {
        id: modId,
        version: '1.0.0',
        displayName: 'Symlink Probe',
        manifestSchemaVersion: 1,
        engines: { velaros: '*', agent: '*' },
        trust: 'marketplace-signed',
        contributes: {},
      },
      ui: null,
    }),
    'utf8'
  )
  // 形态合法但签不对的 sidecar：让流程走到「算产物摘要」那一步，而不是停在「缺少签名文件」。
  await writeFile(
    join(packDirectory, ModSignatureFileName),
    JSON.stringify({
      payload: {
        modId,
        version: '1.0.0',
        artifactDigest: 'not-the-real-digest',
        serial: `invalid-${modId}`,
        notBefore: '2026-01-01T00:00:00.000Z',
        notAfter: '2030-01-01T00:00:00.000Z',
      },
      attestation: {
        algorithm: 'ed25519',
        keyId: 'velaros-mod-signing-v1',
        publicKeySpki: 'MCowBQYDK2VwAyEAi0eNwiMhJurnKRf0snil1KooWVyxEV29pI6E+JWFQw8=',
        signature: Buffer.alloc(64).toString('base64url'),
      },
    }),
    'utf8'
  )
  await writeFile(join(packDirectory, 'panel.js'), 'export default 1\n', 'utf8')
}

void test('pack 目录里的符号链接让产物摘要直接拒绝，不再被静默跳过（S4）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-mod-symlink-'))
  const packsRoot = join(root, 'mods')
  await mkdir(packsRoot, { recursive: true })
  await writeFile(join(root, 'secret.txt'), 'top-secret', 'utf8')

  try {
    const store = new DesktopAgentModPackStore(packsRoot, join(packsRoot, 'registry.json'))

    // ① 对照组：同样的包、同样验不过的签名，失败原因是「验签失败」而不是「符号链接」。
    const cleanPack = join(packsRoot, 'clean-probe')
    await writeSignedClaimingPack(cleanPack, 'clean-probe')
    await assert.rejects(store.installFromDirectory(cleanPack), (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      assert.equal(message.includes('符号链接'), false)
      return true
    })

    // ② 加一条指向包外的软链：摘要计算必须拒绝，而不是「既不遍历也不摘要」地放过去。
    const linkedPack = join(packsRoot, 'symlink-probe')
    await writeSignedClaimingPack(linkedPack, 'symlink-probe')
    await symlink(join(root, 'secret.txt'), join(linkedPack, 'leak.js'))
    await assert.rejects(store.installFromDirectory(linkedPack), (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      assert.ok(message.includes('符号链接'), `期望命中符号链接拒载，实际：${message}`)
      return true
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('资产入口的符号链接逃逸在 storage 边界被 realpath 拦下（S4）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-mod-asset-'))
  const packsRoot = join(root, 'mods')
  const packDirectory = join(packsRoot, 'asset-probe')
  await mkdir(packDirectory, { recursive: true })
  await writeFile(join(root, 'secret.txt'), 'top-secret', 'utf8')
  await writeFile(join(packDirectory, 'panel.js'), 'export default 1\n', 'utf8')
  // 词法上完全合法：相对路径、包内、扩展名在白名单——三条防线一条都拦不住它。
  await symlink(join(root, 'secret.txt'), join(packDirectory, 'leak.js'))

  try {
    const store = new DesktopAgentModPackStore(packsRoot, join(packsRoot, 'registry.json'))

    assert.equal(
      await store.readPackAsset(packDirectory, join(packDirectory, 'panel.js')),
      'export default 1\n'
    )
    await assert.rejects(
      store.readPackAsset(packDirectory, join(packDirectory, 'leak.js')),
      /越出了 pack 目录/u
    )
    // 拒载不是「读到空」——文件本身确实读得出内容，被挡住的是这条通道。
    assert.equal(await readFile(join(root, 'secret.txt'), 'utf8'), 'top-secret')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

function makeSignedFile(payload: {
  modId: string
  version: string
  artifactDigest: string
  serial: string
  notBefore: string
  notAfter: string
}): { file: ReturnType<typeof parseModSignatureFile>; publicKeySpki: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const publicKeySpki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const signature = sign(
    null,
    Buffer.from(canonicalizeModSignaturePayload(payload), 'utf8'),
    privateKey
  ).toString('base64url')
  return {
    file: parseModSignatureFile({
      payload,
      attestation: { algorithm: 'ed25519', keyId: 'probe-v1', publicKeySpki, signature },
    }),
    publicKeySpki,
  }
}

void test('签名密钥可吊销 / 可设有效期，单张签名可按序列号作废（S14）', () => {
  const base = {
    modId: 'probe',
    version: '1.0.0',
    artifactDigest: 'digest',
    serial: 'sig-0001',
    notBefore: '2026-01-01T00:00:00.000Z',
    notAfter: '2030-01-01T00:00:00.000Z',
  }
  const { file, publicKeySpki } = makeSignedFile(base)
  assert.ok(file)
  const verifyAt = (
    now: string,
    keys: readonly TrustedModSigningKey[],
    revocations?: ModSignatureRevocationList
  ) =>
    verifyModSignature({
      signature: file,
      expectedModId: 'probe',
      expectedVersion: '1.0.0',
      artifactDigest: 'digest',
      trustedKeys: keys,
      now: new Date(now),
      ...(revocations === undefined ? {} : { revocations }),
    })

  const liveKey: TrustedModSigningKey = {
    keyId: 'probe-v1',
    publicKeySpki,
    notBefore: '2026-01-01T00:00:00.000Z',
    notAfter: '2030-01-01T00:00:00.000Z',
  }

  // 基线：密钥在闭集内、未吊销、都在有效期内 → 放行。
  assert.deepEqual(verifyAt('2027-01-01T00:00:00.000Z', [liveKey]), {
    ok: true,
    keyId: 'probe-v1',
  })

  // ① 跨时间重放：载荷过了 notAfter 就不再采信（原来「三年前签的包永远有效」）。
  const expired = verifyAt('2031-01-01T00:00:00.000Z', [liveKey])
  assert.equal(expired.ok, false)
  assert.match(expired.ok ? '' : expired.reason, /已过期/u)

  // ② 私钥泄漏的止血手段之一：随包翻牌（要发版）。
  const revokedInPlace = verifyAt('2027-01-01T00:00:00.000Z', [{ ...liveKey, revoked: true }])
  assert.equal(revokedInPlace.ok, false)
  assert.match(revokedInPlace.ok ? '' : revokedInPlace.reason, /已被吊销/u)

  // ③ 止血手段之二：吊销名单（不必发版就能下发）。
  const revokedByList = verifyAt('2027-01-01T00:00:00.000Z', [liveKey], {
    keyIds: ['probe-v1'],
  })
  assert.equal(revokedByList.ok, false)

  // ④ 单张误签只作废这一张，不必整把钥匙陪葬。
  const revokedSerial = verifyAt('2027-01-01T00:00:00.000Z', [liveKey], {
    serials: ['sig-0001'],
  })
  assert.equal(revokedSerial.ok, false)
  assert.match(revokedSerial.ok ? '' : revokedSerial.reason, /序列号/u)

  // ⑤ 密钥自己的有效期：轮换时给旧条目补 notAfter，到期后旧签名自然失效。
  const keyExpired = verifyAt('2027-01-01T00:00:00.000Z', [
    { ...liveKey, notAfter: '2026-06-01T00:00:00.000Z' },
  ])
  assert.equal(keyExpired.ok, false)
})

void test('签名缺少序列号或有效期时拒绝解析', () => {
  assert.equal(
    parseModSignatureFile({
      payload: { modId: 'probe', version: '1.0.0', artifactDigest: 'digest' },
      attestation: {
        algorithm: 'ed25519',
        keyId: 'probe-v1',
        publicKeySpki: 'unused',
        signature: 'unused',
      },
    }),
    null
  )
})

void test('随包内置的吊销名单是已建好的读取点，只是现在还空着（S14）', () => {
  // 钉住的是「机制存在」而不是「现在没人被吊销」：真要吊销时改的是数据，不是验签路径本身。
  assert.deepEqual(BuiltinModSignatureRevocations, { keyIds: [], serials: [] })
})

void test('吊销名单形态不符回 null（拒绝 ≠ 放行）', () => {
  assert.deepEqual(parseModSignatureRevocationList({ serials: ['a'] }), { serials: ['a'] })
  assert.deepEqual(parseModSignatureRevocationList({}), {})
  assert.equal(parseModSignatureRevocationList({ keyIds: 'not-a-list' }), null)
  assert.equal(parseModSignatureRevocationList({ serials: [1] }), null)
  assert.equal(parseModSignatureRevocationList(null), null)
})
