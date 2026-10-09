// 用途：为 Desktop 打包自包含的 Computer Use 运行时，随应用交付。
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ComputerHelperVersion, createComputerHelperLocator } from '@velaros-ai/velaros/computer'

import { checkPython, installPythonPackages, preparePython } from './pythonRuntime.mjs'

export async function packageComputerUseResources(repoRoot) {
  const source = createComputerHelperLocator().bundledSourceRoot()
  const requirement =
    process.platform === 'darwin'
      ? 'requirements.txt'
      : process.platform === 'win32'
        ? 'requirements-win.txt'
        : 'requirements-linux.txt'
  const hash = createHash('sha256')
    .update(ComputerHelperVersion)
    .update(await readFile(join(source, requirement)))
    .update(await readFile(fileURLToPath(new URL('./pythonRuntime.mjs', import.meta.url))))
    .digest('hex')
  const name = `computeruse-${process.platform}-${process.arch}`
  const parent = join(repoRoot, 'build/electron/resources/computer-use')
  const output = join(parent, name)
  const receipt = await readFile(join(output, 'build-hash'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  if (receipt === hash) return output
  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(join(parent, '.prepare-'))
  try {
    await cp(source, staging, { recursive: true })
    await preparePython(staging, join(repoRoot, 'build/cache/python'))
    await installPythonPackages(
      staging,
      ['-r', join(source, requirement)],
      join(repoRoot, 'build/cache/pip')
    )
    await checkPython(
      staging,
      process.platform === 'darwin' ? 'import Quartz, PIL, mss' : 'import PIL, mss'
    )
    await writeFile(
      join(staging, 'package.json'),
      JSON.stringify({ name, version: ComputerHelperVersion, private: true }) + '\n'
    )
    await writeFile(join(staging, 'build-hash'), hash)
    await rm(output, { recursive: true, force: true })
    await rename(staging, output)
    return output
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(
    await packageComputerUseResources(resolve(dirname(fileURLToPath(import.meta.url)), '../..'))
  )
}
