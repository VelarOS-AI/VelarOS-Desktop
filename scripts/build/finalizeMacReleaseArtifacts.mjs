#!/usr/bin/env node
// 用途：在 electron-builder 生成最终 DMG 后补齐外层签名、公证票据和更新元数据。

import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { buildBlockMap } from 'app-builder-lib/out/targets/blockmap/blockmap.js'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const releaseRoot = join(repoRoot, 'release')
const defaultIdentity = 'Developer ID Application: zhenglian zhang (BQLV66VD9C)'

async function runCommand(executable, args) {
  try {
    return await execFileAsync(executable, args, { maxBuffer: 10 * 1024 * 1024 })
  } catch (error) {
    const detail = `${error?.stdout ?? ''}${error?.stderr ?? ''}${error?.message ?? ''}`.trim()
    throw new Error(`${executable} ${args.join(' ')} 失败${detail ? `：${detail}` : ''}`)
  }
}

async function passesCommand(executable, args) {
  try {
    await runCommand(executable, args)
    return true
  } catch {
    return false
  }
}

async function hashFile(path, algorithm) {
  const hash = createHash(algorithm)
  await new Promise((resolveStream, rejectStream) => {
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', resolveStream)
    stream.on('error', rejectStream)
  })
  return hash.digest('base64')
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function updateDmgMetadata(metadata, fileName, sha512, size) {
  const pattern = new RegExp(
    `(  - url: ${escapeRegExp(fileName)}\\n    sha512: )[^\\n]+(\\n    size: )\\d+`,
    'u'
  )
  if (!pattern.test(metadata)) {
    throw new Error(`latest-mac.yml 缺少 ${fileName} 的更新记录`)
  }
  return metadata.replace(pattern, `$1${sha512}$2${String(size)}`)
}

async function verifyNotarizedDmg(path) {
  await runCommand('codesign', ['--verify', '--strict', '--verbose=4', path])
  await runCommand('xcrun', ['stapler', 'validate', path])
  await runCommand('spctl', [
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    '--verbose=4',
    path,
  ])
}

async function isAlreadyNotarized(path) {
  return (
    (await passesCommand('codesign', ['--verify', '--strict', path])) &&
    (await passesCommand('xcrun', ['stapler', 'validate', path])) &&
    (await passesCommand('spctl', [
      '--assess',
      '--type',
      'open',
      '--context',
      'context:primary-signature',
      path,
    ]))
  )
}

async function signAndNotarizeDmg(path) {
  const identity = process.env.CSC_NAME?.trim() || defaultIdentity
  const profile = process.env.APPLE_KEYCHAIN_PROFILE?.trim() || 'velaros-notary'
  await runCommand('codesign', ['--force', '--sign', identity, '--timestamp', path])
  const submission = await runCommand('xcrun', [
    'notarytool',
    'submit',
    path,
    '--keychain-profile',
    profile,
    '--wait',
    '--output-format',
    'json',
  ])
  let result
  try {
    result = JSON.parse(submission.stdout)
  } catch {
    throw new Error(`Apple 公证没有返回有效 JSON：${basename(path)}`)
  }
  if (result.status !== 'Accepted') {
    throw new Error(`Apple 未接受 ${basename(path)}：${result.status ?? 'unknown'}`)
  }
  await runCommand('xcrun', ['stapler', 'staple', path])
  await verifyNotarizedDmg(path)
}

async function finalizeMacReleaseArtifacts() {
  if (process.platform !== 'darwin') throw new Error('最终 DMG 公证只能在 macOS 上执行')
  const entries = await readdir(releaseRoot, { withFileTypes: true })
  const dmgNames = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.dmg'))
    .map((entry) => entry.name)
  if (dmgNames.length === 0) throw new Error('release/ 中没有待完成的 DMG')

  const metadataPath = join(releaseRoot, 'latest-mac.yml')
  let metadata = await readFile(metadataPath, 'utf8')
  for (const dmgName of dmgNames) {
    const dmgPath = join(releaseRoot, dmgName)
    if (!(await isAlreadyNotarized(dmgPath))) {
      await signAndNotarizeDmg(dmgPath)
    } else {
      await verifyNotarizedDmg(dmgPath)
    }
    const blockmapPath = `${dmgPath}.blockmap`
    const updateInfo = await buildBlockMap(dmgPath, 'gzip', blockmapPath)
    const sha512 = updateInfo.sha512 || (await hashFile(dmgPath, 'sha512'))
    metadata = updateDmgMetadata(metadata, dmgName, sha512, updateInfo.size)
    console.log(`final DMG security ok: ${dmgName} (Developer ID, notarized, stapled)`)
  }
  await writeFile(metadataPath, metadata)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  finalizeMacReleaseArtifacts().catch((error) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}

export { finalizeMacReleaseArtifacts, updateDmgMetadata }
