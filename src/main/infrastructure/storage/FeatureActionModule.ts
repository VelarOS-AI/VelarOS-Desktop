import { open, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import type { SkillRecord } from '@velaros-ai/capabilities/skills/contracts'
import { AppError } from '@velaros-ai/velaros/core/error'
import { scriptContractCompiler } from '@velaros-ai/velaros/script'
import { z } from 'zod'

import { userFacingError } from '@shared/UserFacingError'

/** 注册处持有不可变安装租约。读取时再核对真实路径和大小，只传递源码文本给隔离进程。 */
async function readModuleFile(root: string, path: string): Promise<string> {
  const file = await realpath(join(root, path))
  const inside = relative(root, file)
  if (
    isAbsolute(inside) ||
    inside === '..' ||
    inside.startsWith(`..${sep}`) ||
    inside.split(sep).join('/') !== path
  )
    throw new AppError('PERMISSION', 'Feature operation points outside its installation')
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > 1024 * 1024)
      throw new AppError('LIMIT', 'Feature operation source or declaration exceeds 1 MiB')
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
}

interface ActionModule {
  source: string
  requiresInput: boolean
  input: z.ZodType
  output: z.ZodType
}

/** 声明使用已发行 Platform 编译器，页面动作只装配用户选中的无外部效果操作。 */
export async function readFeatureActionModule(
  record: SkillRecord,
  module: string,
  operation: string
): Promise<ActionModule> {
  const capability = record.manifest.contribution.capabilities.find(
    (item) => item.module === module
  )
  if (!capability) throw new AppError('UNAVAILABLE', 'Feature does not export this action module')
  const directory = await realpath(record.directory)
  const contract = scriptContractCompiler.compile(
    await readModuleFile(directory, capability.contract),
    module
  )
  const descriptor = Object.hasOwn(contract.operations, operation) && contract.operations[operation]
  if (!descriptor) throw new AppError('UNAVAILABLE', 'Feature action operation is not exported')
  if (descriptor.effects !== 'none' || descriptor.allowedModes?.includes('execute'))
    throw userFacingError(
      'UNAVAILABLE',
      'Feature UI actions support pure browser operations only',
      { key: 'featureActions.unsupported' }
    )
  const source = await readModuleFile(directory, capability.entry)
  return {
    source,
    requiresInput: descriptor.hasInput && !contract.optionalInputs.includes(operation),
    input: z.fromJSONSchema(descriptor.input as z.core.JSONSchema.JSONSchema, {
      defaultTarget: 'draft-7',
    }),
    output: z.fromJSONSchema(descriptor.output as z.core.JSONSchema.JSONSchema, {
      defaultTarget: 'draft-7',
    }),
  }
}
