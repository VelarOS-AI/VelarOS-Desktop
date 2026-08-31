#!/usr/bin/env node
// 用途：构建 whisper.cpp CLI 并连同多语言 small 模型组装成可下载的资源插件平台包。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const WhisperCppVersion = ResourcePlugins.find(({ id }) => id === 'whisper').version
const CmakeVersion = '4.4.0'
const WhisperModelName = 'ggml-small.bin'
const WhisperModelSha1 = '55356645c2b361a969dfd0ef2c5a50d530afd8d5'
const WhisperModelUrl =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const cacheRoot = resolveGeneratedPath(repoRoot, 'electron', '.whisper-build')
const defaultSourceRoot = join(cacheRoot, `whisper.cpp-${WhisperCppVersion}`)
const sourceRoot = resolve(process.env.VELAROS_WHISPER_SOURCE_DIR || defaultSourceRoot)
const buildRoot = join(cacheRoot, `build-${process.platform}-${process.arch}`)
const cmakeToolRoot = join(cacheRoot, 'cmake-tool')
const cachedCmakePath = join(
  cmakeToolRoot,
  'cmake',
  'data',
  'bin',
  process.platform === 'win32' ? 'cmake.exe' : 'cmake'
)
const modelCachePath = join(cacheRoot, 'models', WhisperModelName)
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'whisper')
const packageName = `whisper-${process.platform}-${process.arch}`
const outputPackageRoot = join(outputRoot, packageName)

async function exists(path) {
  return access(path).then(
    () => true,
    () => false
  )
}

async function run(command, args, options = {}) {
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, { cwd: repoRoot, stdio: 'inherit', ...options })
    child.on('error', rejectRun)
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolveRun()
        return
      }
      rejectRun(
        new Error(
          `${command} ${args.join(' ')} failed with ${signal ? `signal ${signal}` : `exit code ${code}`}`
        )
      )
    })
  })
}

async function resolveCmakeCommand() {
  const candidates = [
    process.env.VELAROS_CMAKE_COMMAND?.trim(),
    'cmake',
    cachedCmakePath,
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      await run(candidate, ['--version'], { stdio: 'ignore' })
      return candidate
    } catch {
      // 继续尝试下一个明确的 CMake 来源。
    }
  }

  const pythonCandidates = [
    process.env.VELAROS_PYTHON_COMMAND?.trim(),
    process.platform === 'win32' ? 'python' : 'python3',
    'python',
  ].filter(Boolean)
  let python
  for (const candidate of [...new Set(pythonCandidates)]) {
    try {
      await run(candidate, ['--version'], { stdio: 'ignore' })
      python = candidate
      break
    } catch {
      // 继续寻找可用的 Python，只用于引导构建工具。
    }
  }
  if (!python) {
    throw new Error(
      'CMake is unavailable and Python was not found for automatic setup. Set VELAROS_CMAKE_COMMAND or VELAROS_PYTHON_COMMAND.'
    )
  }

  await mkdir(cmakeToolRoot, { recursive: true })
  console.log(`CMake was not found; installing cmake@${CmakeVersion} into the build cache...`)
  await run(python, [
    '-m',
    'pip',
    'install',
    '--disable-pip-version-check',
    '--target',
    cmakeToolRoot,
    `cmake==${CmakeVersion}`,
  ])
  try {
    await run(cachedCmakePath, ['--version'], { stdio: 'ignore' })
    return cachedCmakePath
  } catch {
    // 下面给出统一的可操作错误。
  }
  throw new Error(
    `Automatic CMake setup did not produce ${cachedCmakePath}. Set VELAROS_CMAKE_COMMAND to a working CMake executable.`
  )
}

async function ensureSource() {
  if (await exists(join(sourceRoot, 'CMakeLists.txt'))) return
  if (process.env.VELAROS_WHISPER_SOURCE_DIR) {
    throw new Error(`Whisper source not found at ${sourceRoot}`)
  }

  await mkdir(dirname(sourceRoot), { recursive: true })
  await run('git', [
    'clone',
    '--depth',
    '1',
    '--branch',
    `v${WhisperCppVersion}`,
    'https://github.com/ggml-org/whisper.cpp.git',
    sourceRoot,
  ])
}

async function sha1Of(path) {
  const hash = createHash('sha1')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function expectedModelSha1() {
  return process.env.VELAROS_WHISPER_MODEL_SHA1?.trim() || WhisperModelSha1
}

async function hasValidModel(path) {
  if (!(await exists(path))) return false
  return (await sha1Of(path)) === expectedModelSha1()
}

async function downloadModel(targetPath) {
  const partialPath = `${targetPath}.partial-${process.pid}`
  await rm(partialPath, { force: true })
  const configured = process.env.VELAROS_WHISPER_MODEL_PATH?.trim()
  try {
    if (configured) {
      await copyFile(resolve(configured), partialPath)
    } else {
      console.log(`Downloading ${WhisperModelName} into the build cache...`)
      const response = await fetch(WhisperModelUrl)
      if (!response.ok || !response.body) {
        throw new Error(`Whisper model download failed: HTTP ${response.status}`)
      }
      await pipeline(Readable.fromWeb(response.body), createWriteStream(partialPath))
    }

    const expectedSha1 = expectedModelSha1()
    const actualSha1 = await sha1Of(partialPath)
    if (actualSha1 !== expectedSha1) {
      throw new Error(`Whisper model checksum mismatch: expected ${expectedSha1}, got ${actualSha1}`)
    }
    await rm(targetPath, { force: true })
    await rename(partialPath, targetPath)
  } finally {
    await rm(partialPath, { force: true })
  }
}

async function ensureCachedModel() {
  if (await hasValidModel(modelCachePath)) return

  await mkdir(dirname(modelCachePath), { recursive: true })
  const existingOutputModel = join(outputPackageRoot, 'models', WhisperModelName)
  if (await hasValidModel(existingOutputModel)) {
    await copyFile(existingOutputModel, modelCachePath)
    return
  }

  await rm(modelCachePath, { force: true })
  await downloadModel(modelCachePath)
}

async function resolveBuiltCli() {
  const executable = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'
  const candidates = [
    join(buildRoot, 'bin', executable),
    join(buildRoot, 'bin', 'Release', executable),
  ]
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate
  }
  throw new Error(`whisper-cli build output not found under ${buildRoot}`)
}

async function main() {
  const cmake = await resolveCmakeCommand()
  await ensureSource()
  await ensureCachedModel()
  await run(cmake, [
    '-S',
    sourceRoot,
    '-B',
    buildRoot,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_SERVER=OFF',
  ])
  await run(cmake, [
    '--build',
    buildRoot,
    '--config',
    'Release',
    '--target',
    'whisper-cli',
    '-j',
  ])

  const cliPath = await resolveBuiltCli()
  await rm(outputRoot, { recursive: true, force: true })
  await mkdir(join(outputPackageRoot, 'bin'), { recursive: true })
  await mkdir(join(outputPackageRoot, 'models'), { recursive: true })

  const outputCliPath = join(
    outputPackageRoot,
    'bin',
    process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'
  )
  await copyFile(cliPath, outputCliPath)
  if (process.platform !== 'win32') await chmod(outputCliPath, 0o755)
  await copyFile(modelCachePath, join(outputPackageRoot, 'models', WhisperModelName))
  await copyFile(join(sourceRoot, 'LICENSE'), join(outputPackageRoot, 'LICENSE'))

  await writeFile(
    join(outputPackageRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: packageName,
        version: WhisperCppVersion,
        private: true,
        velaros: {
          tool: 'whisper',
          runtime: 'whisper.cpp',
          model: 'small',
          modelFile: WhisperModelName,
        },
      },
      null,
      2
    )}\n`
  )

  const manifest = JSON.parse(await readFile(join(outputPackageRoot, 'package.json'), 'utf8'))
  console.log(`Bundled Whisper resource: ${manifest.name}@${manifest.version}`)
}

await main()
