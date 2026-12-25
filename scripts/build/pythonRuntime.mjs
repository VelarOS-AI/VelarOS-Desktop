// 用途：下载并校验固定版本的自包含 CPython，供应用和插件分别打包，避免依赖用户机器上的 Python。
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { x as extract } from 'tar'

const run = promisify(execFile)
const Release = '20261003'
const Version = '3.12.15'
const Targets = {
  'darwin-arm64': [
    'aarch64-apple-darwin',
    'ad8d0c637c0a36b967b310e2c07254f4d2ca8cabaa7699e55ed6290aceb481a2',
  ],
  'darwin-x64': [
    'x86_64-apple-darwin',
    '562c30864ece2cb1d3e0ad66a1acd498611a47e5a10ce81b99158bef1ccbd355',
  ],
  'linux-arm64': [
    'aarch64-unknown-linux-gnu',
    '6541297dd1798dec8b98c3ad7492808a5b9d1c126801ceb2011e7754cd20d1ce',
  ],
  'linux-x64': [
    'x86_64-unknown-linux-gnu',
    '731af898886c5f821890dc901eca3c651cca8e51fa7308c159d12a1194aeac91',
  ],
  'win32-arm64': [
    'aarch64-pc-windows-msvc',
    'b39c6c3aac8a88ae42fd4f2ca5a832d1e78b55506f33f0498de4dd6fc38b5162',
  ],
  'win32-x64': [
    'x86_64-pc-windows-msvc',
    '6fba7f2ae506facf41d457ea8293c7497910a675c69a4e954875169410a50402',
  ],
}

export function pythonExecutable(root) {
  return process.platform === 'win32'
    ? join(root, 'python', 'python.exe')
    : join(root, 'python', 'bin', 'python3')
}

export async function preparePython(root, cache, { preserveSymlinks = false } = {}) {
  const target = Targets[`${process.platform}-${process.arch}`]
  if (!target) throw new Error('Unsupported Python runtime platform')
  const [triple, checksum] = target
  await mkdir(cache, { recursive: true })
  const name = `cpython-${Version}+${Release}-${triple}-install_only_stripped.tar.gz`
  const archive = join(cache, name)
  let content = await readFile(archive).catch((error) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (!content || createHash('sha256').update(content).digest('hex') !== checksum) {
    if (process.env.VELAROS_OFFLINE_BUILD === '1')
      throw new Error('Missing verified CPython archive: ' + name)
    const temporary = await mkdtemp(join(cache, 'download-'))
    try {
      const downloaded = join(temporary, name)
      await run(
        'curl',
        [
          '--fail',
          '--location',
          '--retry',
          '2',
          '--output',
          downloaded,
          `https://github.com/astral-sh/python-build-standalone/releases/download/${Release}/${encodeURIComponent(name)}`,
        ],
        { timeout: 300_000, maxBuffer: 1024 * 1024 }
      )
      content = await readFile(downloaded)
      if (createHash('sha256').update(content).digest('hex') !== checksum)
        throw new Error('CPython download checksum mismatch')
      await rename(downloaded, archive)
    } finally {
      await rm(temporary, { recursive: true, force: true })
    }
  }
  await mkdir(root, { recursive: true })
  await extract({
    file: archive,
    cwd: root,
    strict: true,
    // The Linux ncurses database contains names that differ only by case.
    // Linux already supplies terminfo and the portable Feature importer rejects those collisions.
    filter: (path) =>
      process.platform !== 'linux' || !/^python\/share\/terminfo(?:\/|$)/u.test(path),
  })
  if (!preserveSymlinks) {
    // 插件归档要求普通文件；macOS 应用包可以保留解释器自带的相对链接。
    const expanded = join(root, 'python-copy')
    await cp(join(root, 'python'), expanded, { recursive: true, dereference: true })
    await rm(join(root, 'python'), { recursive: true, force: true })
    await rename(expanded, join(root, 'python'))
  }
  await writeFile(
    join(root, 'python-source.json'),
    JSON.stringify({ release: Release, version: Version, file: name, sha256: checksum }, null, 2) +
      '\n'
  )
}

export async function installPythonPackages(root, args, cache, pythonFlags = ['-I']) {
  const installation = run(
    pythonExecutable(root),
    [
      ...pythonFlags,
      '-m',
      'pip',
      '--isolated',
      'install',
      ...(process.env.VELAROS_OFFLINE_BUILD === '1'
        ? ['--no-index']
        : ['--index-url', 'https://pypi.org/simple']),
      '--disable-pip-version-check',
      '--timeout',
      '60',
      '--no-compile',
      '--cache-dir',
      cache,
      ...args,
    ],
    {
      timeout: 900_000,
      maxBuffer: 8 * 1024 * 1024,
      // 源码依赖的构建子进程也使用同一缓存和下载超时。
      env: {
        ...process.env,
        PIP_CACHE_DIR: cache,
        PIP_TIMEOUT: '60',
        PIP_DISABLE_PIP_VERSION_CHECK: '1',
      },
    }
  )
  installation.child.stdout?.pipe(process.stdout, { end: false })
  installation.child.stderr?.pipe(process.stderr, { end: false })
  await installation
  await run(pythonExecutable(root), [...pythonFlags, '-m', 'pip', 'check'], { timeout: 30_000 })
  const { stdout } = await run(pythonExecutable(root), [...pythonFlags, '-m', 'pip', 'freeze'], {
    timeout: 30_000,
  })
  await writeFile(join(root, 'requirements.lock.txt'), stdout)
}

export async function checkPython(root, source, timeoutMs = 30_000) {
  await run(pythonExecutable(root), ['-I', '-B', '-c', source], {
    timeout: timeoutMs,
    env: { ...process.env, PYTHONPATH: '', PYTHONHOME: '' },
  })
}

// 随应用分发的独立环境与 MarkItDown 插件各自锁定，不共享 site-packages。
const requirements = new URL('./python-requirements.txt', import.meta.url)
const verifySource = `import sys, io, tempfile, os
assert sys.version.split()[0] == "${Version}"
with tempfile.TemporaryDirectory() as folder:
    os.environ["MPLCONFIGDIR"] = folder
    import numpy, pandas, matplotlib, openpyxl, PIL.Image, pypdf, docx, pptx, requests, bs4
    matplotlib.use("Agg")
    from matplotlib.figure import Figure
    image = io.BytesIO()
    Figure(figsize=(1,1)).savefig(image, format="png")
    assert PIL.Image.open(image).format == "PNG"
    sheet = io.BytesIO()
    pandas.DataFrame({"x":[1,2]}).to_excel(sheet, engine="openpyxl", index=False)
    assert openpyxl.load_workbook(sheet).active["A3"].value == 2
`

export async function assertStandardPython(root) {
  await checkPython(root, verifySource, 90_000)
}

export async function prepareStandardPython(repoRoot, development = false) {
  const cache = join(repoRoot, 'build/cache')
  const parent = development ? cache : join(repoRoot, 'build/electron/resources')
  const root = join(parent, 'python-runtime')
  const lock = await readFile(requirements)
  const fingerprint = createHash('sha256')
    .update(lock)
    .update(JSON.stringify([Version, Release, process.platform, process.arch]))
    .digest('hex')
  if (development) {
    try {
      const marker = await readFile(join(root, 'version.txt'), 'utf8')
      if (marker === fingerprint) {
        await run(pythonExecutable(root), ['-I', '-B', '-c', 'import sys'], { timeout: 10000 })
        return root
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  await mkdir(parent, { recursive: true })
  const stage = await mkdtemp(join(parent, '.python-runtime-'))
  try {
    const macAppBundle = !development && process.platform === 'darwin'
    // pip 自身导入的模块也会写入 .pyc；打包时不要把构建缓存带进签名与更新。
    const pythonFlags = macAppBundle ? ['-I', '-B'] : ['-I']
    await preparePython(stage, join(cache, 'python'), { preserveSymlinks: macAppBundle })
    const wheels = join(cache, 'python-wheels')
    await mkdir(wheels, { recursive: true })
    const file = join(stage, 'requirements.txt')
    await writeFile(file, lock)
    const pinned = ['--only-binary=:all:', '--require-hashes', '-r', file]
    // 在线构建先填充 wheel 缓存。安装只读已核对的本地文件，离线构建不访问索引。
    if (process.env.VELAROS_OFFLINE_BUILD !== '1') {
      await run(
        pythonExecutable(stage),
        [
          ...pythonFlags,
          '-m',
          'pip',
          '--isolated',
          'download',
          '--disable-pip-version-check',
          '--index-url',
          'https://pypi.org/simple',
          '--dest',
          wheels,
          '--timeout',
          '60',
          '--cache-dir',
          join(cache, 'pip'),
          ...pinned,
        ],
        { timeout: 900_000, maxBuffer: 8 * 1024 * 1024 }
      )
    }
    await installPythonPackages(
      stage,
      ['--no-index', '--find-links', wheels, ...pinned],
      join(cache, 'pip'),
      pythonFlags
    )
    await assertStandardPython(stage)
    await writeFile(join(stage, 'version.txt'), fingerprint)
    const previous = await mkdtemp(join(parent, '.previous-python-'))
    let saved = false
    try {
      await rename(root, join(previous, 'runtime'))
      saved = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    try {
      await rename(stage, root)
    } catch (error) {
      if (saved) await rename(join(previous, 'runtime'), root)
      throw error
    }
    await rm(previous, { recursive: true, force: true })
    return root
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
