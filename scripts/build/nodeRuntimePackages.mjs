// 用途：为独立 Node 复制默认 npm 环境，并核验发行资源的完整性与实际可用性。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'

import { NodeDefaultPackages } from '@velaros-ai/velaros/script'

import { canonicalJson } from '../publishing/canonicalJson.mjs'
import {
  prepareNodeRuntimePackages as prepare,
  assertNodeRuntimePackageFiles as verify,
  inventory,
} from '@velaros-ai/host-build/nodeRuntime'
export async function prepareNodeRuntimePackages(
  repository,
  destination,
  { signMacSeed = false } = {}
) {
  await prepare(repository, destination, {
    defaults: NodeDefaultPackages,
    serialize: canonicalJson,
  })
  if (!signMacSeed) return

  // Apple notarization checks native binaries even when nested in the seed archive.
  const manifestPath = join(destination, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const binaries = manifest.executables.filter((file) =>
    /(?:^|\/)@vscode\/ripgrep-darwin-(?:arm64|x64)\/bin\/rg$/u.test(file)
  )
  assert(binaries.length > 0, 'macOS 首装种子未找到 ripgrep 可执行文件')
  const run = promisify(execFile)
  for (const relativePath of binaries) {
    const path = join(destination, relativePath)
    await run(
      '/usr/bin/codesign',
      [
        '--force',
        '--options',
        'runtime',
        '--timestamp',
        '--sign',
        process.env.CSC_NAME || 'Developer ID Application: zhenglian zhang (BQLV66VD9C)',
        ...(process.env.CSC_KEYCHAIN ? ['--keychain', process.env.CSC_KEYCHAIN] : []),
        path,
      ],
      { timeout: 120_000 }
    )
    await run('/usr/bin/codesign', ['--verify', '--strict', path], { timeout: 30_000 })
  }
  const executables = []
  const files = await inventory(destination, destination, executables)
  await writeFile(
    manifestPath,
    canonicalJson({ ...manifest, files, executables: executables.sort() })
  )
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
