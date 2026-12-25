// 用途：为独立 Node 复制默认 npm 环境，并核验发行资源的完整性与实际可用性。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'

import { NodeDefaultPackages } from '@velaros-ai/velaros/script'

import { canonicalJson } from '../publishing/canonicalJson.mjs'
import {
  macDistributionCodeIdentity,
  signMacDistributionBinaries,
} from './macDistributionSignature.mjs'
import {
  prepareNodeRuntimePackages as prepare,
  assertNodeRuntimePackageFiles as verify,
  inventory,
} from '@velaros-ai/host-build/nodeRuntime'
export async function prepareNodeRuntimePackages(
  repository,
  destination,
  { signMacSeed = false, previousMacPackages } = {}
) {
  await prepare(repository, destination, {
    defaults: NodeDefaultPackages,
    serialize: canonicalJson,
  })
  if (!signMacSeed) return

  // Apple notarization checks native binaries even when nested in the seed archive.
  const manifestPath = join(destination, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  assert((await signMacDistributionBinaries(destination)) > 0, 'macOS 首装种子未找到原生可执行文件')
  const executables = []
  const files = await inventory(destination, destination, executables)
  await writeFile(
    manifestPath,
    canonicalJson({ ...manifest, files, executables: executables.sort() })
  )
  if (
    previousMacPackages &&
    (await reuseSignedMacRuntimePackages(destination, previousMacPackages))
  ) {
    console.log('macOS 复用已验签的运行时种子文件')
  }
}

/** 仅在运行时内容一致时保留上一份签名原件和原始 manifest。 */
export async function reuseSignedMacRuntimePackages(
  destination,
  previous,
  { codeIdentity = macDistributionCodeIdentity } = {}
) {
  const { files: currentFiles, ...current } = await readManifest(destination)
  const { files: previousFiles, ...prior } = await readManifest(previous)
  if (canonicalJson(current) !== canonicalJson(prior)) return false
  const paths = Object.keys(currentFiles).sort()
  if (canonicalJson(paths) !== canonicalJson(Object.keys(previousFiles).sort())) return false

  const changed = paths.filter((path) => currentFiles[path] !== previousFiles[path])
  if (changed.some((path) => !current.executables.includes(path))) return false
  await verify(previous, NodeDefaultPackages)
  for (const path of changed) {
    const [candidate, installed] = await Promise.all([
      codeIdentity(join(destination, path)),
      codeIdentity(join(previous, path)),
    ])
    if (!candidate || canonicalJson(candidate) !== canonicalJson(installed)) return false
  }
  for (const path of changed) await copyFile(join(previous, path), join(destination, path))
  await copyFile(join(previous, 'manifest.json'), join(destination, 'manifest.json'))
  await verify(destination, NodeDefaultPackages)
  return true
}

async function readManifest(directory) {
  return JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'))
}
export async function assertNodeRuntimePackages(directory, executable) {
  const manifest = await verify(directory, NodeDefaultPackages)
  // 打包产物仍可能位于仓库内；使用同字节副本，避免原生解析借用上层开发依赖。
  const parent = await realpath(tmpdir())
  const temporary = await mkdtemp(join(parent, 'velaros-node-resource-probe-'))
  try {
    const isolated = join(temporary, 'runtime')
    await cp(directory, isolated, { recursive: true })
    assert.deepEqual(await inventory(isolated), manifest.files, '隔离探针的资源副本与产物不一致')
    return await probeNodeRuntimePackages(isolated, executable, manifest)
  } finally {
    const target = await realpath(temporary)
    assert.match(relative(parent, target), /^velaros-node-resource-probe-[^\\/]+$/u)
    await rm(target, { recursive: true, force: true })
  }
}

/** 在仓库之外执行实际资源，包目录与发行 Node 可执行文件保持各自身份。 */
async function probeNodeRuntimePackages(directory, executable, manifest) {
  const { stdout } = await promisify(execFile)(
    executable,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    import {execa} from 'execa';import {rgPath} from '@vscode/ripgrep';
    import {globby} from 'globby';import {diffLines} from 'diff';
    import {readFile} from 'node:fs/promises';
    assert.equal(JSON.parse(await readFile('package.json','utf8')).type,'module');
    for (const name of ['yaml','fs-extra','cheerio','csv-parse','csv-stringify','lodash-es','date-fns','p-limit','jszip','zod','typescript','ts-morph']) {
      await assert.rejects(import(name),{code:'ERR_MODULE_NOT_FOUND'},name);
    }
    assert((await globby('package.json')).includes('package.json'));
    await assert.rejects(globby('{'.repeat(4000)+'a,b'+'}'.repeat(4000)),/maximum depth/);
    assert(diffLines('a','b').some(part=>part.added));
    assert.match((await execa(rgPath,['--version'])).stdout,/ripgrep/);
    console.log('NODE_DEFAULT_PACKAGES_VERIFIED');
  `,
    ],
    {
      cwd: directory,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', PATH: '' },
      timeout: 10_000,
      maxBuffer: 64_000,
    }
  )
  assert.match(stdout, /NODE_DEFAULT_PACKAGES_VERIFIED/u)
  assert.deepEqual(manifest.skills, {})

  assert.deepEqual(Object.keys(manifest.installers), ['npm'])
  const npm = await promisify(execFile)(
    executable,
    [join(directory, 'node_modules/npm/bin/npm-cli.js'), '--version'],
    {
      cwd: directory,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', PATH: '' },
      timeout: 10_000,
      maxBuffer: 64_000,
    }
  )
  assert.equal(npm.stdout.trim(), manifest.installers.npm)
  return Object.keys(manifest.files).length
}
