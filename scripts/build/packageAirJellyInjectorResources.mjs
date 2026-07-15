#!/usr/bin/env node
// 用途：把 AirJelly Injector 源码加密成官方插件资源；输出目录不包含任何明文 JS。
import { createCipheriv, createHash, createHmac } from 'node:crypto'
import { readFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const plugin = ResourcePlugins.find(({ id }) => id === 'airjelly-injector')
if (!plugin?.version) throw new Error('airjelly-injector 版本未配置')

const keyId = String(process.env.VELAROS_AIRJELLY_INJECTOR_KEY_ID || '').trim()
const keyBase64 = String(process.env.VELAROS_AIRJELLY_INJECTOR_KEY_BASE64 || '').trim()
if (!/^[A-Za-z0-9._-]{1,128}$/u.test(keyId)) {
  throw new Error('VELAROS_AIRJELLY_INJECTOR_KEY_ID 缺失或格式无效')
}
const key = Buffer.from(keyBase64, 'base64')
if (key.byteLength !== 32 || key.toString('base64') !== keyBase64) {
  throw new Error('VELAROS_AIRJELLY_INJECTOR_KEY_BASE64 必须是 32 字节标准 Base64')
}

const sourcePath = join(repoRoot, 'scripts', 'provider-scripts', 'airjelly-provider.js')
const source = await readFile(sourcePath)
const plaintextSha256 = sha256(source)
const aad = [
  'velaros-official-plugin-v1',
  'airjelly-injector',
  plugin.version,
  keyId,
  plaintextSha256,
].join(':')
// 以 key + release identity 派生可复现 nonce；同一 key 下不同明文/version 不复用 nonce。
const iv = createHmac('sha256', key)
  .update(`airjelly-injector:${plugin.version}:${plaintextSha256}`)
  .digest()
  .subarray(0, 12)
const cipher = createCipheriv('aes-256-gcm', key, iv)
cipher.setAAD(Buffer.from(aad, 'utf8'))
const ciphertext = Buffer.concat([cipher.update(source), cipher.final()])
const authTag = cipher.getAuthTag()

const runtimeRoot = join(repoRoot, 'out', 'resources', plugin.dir, 'runtime')
await rm(join(repoRoot, 'out', 'resources', plugin.dir), { recursive: true, force: true })
await mkdir(runtimeRoot, { recursive: true })
await writeFile(join(runtimeRoot, 'injector.enc'), ciphertext, { mode: 0o600 })
await writeFile(
  join(runtimeRoot, 'plugin.json'),
  `${JSON.stringify(
    {
      schemaVersion: 1,
      id: 'airjelly-injector',
      version: plugin.version,
      encryptedEntry: 'injector.enc',
      encryption: {
        algorithm: 'aes-256-gcm',
        keyId,
        ivBase64: iv.toString('base64'),
        authTagBase64: authTag.toString('base64'),
        aad,
        plaintextSha256,
        ciphertextSha256: sha256(ciphertext),
      },
    },
    null,
    2
  )}\n`
)
await writeFile(
  join(runtimeRoot, 'package.json'),
  `${JSON.stringify(
    {
      name: '@velaros-internal/airjelly-injector-runtime',
      version: plugin.version,
      private: true,
    },
    null,
    2
  )}\n`
)

source.fill(0)
key.fill(0)
iv.fill(0)
authTag.fill(0)
ciphertext.fill(0)
console.log(`packaged encrypted AirJelly Injector resources v${plugin.version}`)

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}
