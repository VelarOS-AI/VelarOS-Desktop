import { lstat, readFile, realpath } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, sep } from 'node:path'

import type { FeatureDefinition } from '@velaros/ipc'
import {
  featureManifestSdk,
  type FeatureExportedOperation,
  type FeatureManifestV2,
} from '@velaros/ipc/feature-contract'
import { isObject } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { scriptContractCompiler } from '@velaros-ai/velaros/script'

import { FeatureDefinitionSchema } from '../../domain/rules/FeatureRules'

export const DesktopHostApi = '1.0.0'
export interface InstalledFeatureDefinition extends FeatureDefinition {
  readonly author?: FeatureManifestV2
  readonly operations?: readonly FeatureExportedOperation[]
}

/** 资源引用解析到归档内的普通文件；验证声明与入口时不加载作者代码。 */
async function resolveFile(root: string, path: string, limit?: number): Promise<string> {
  const file = await realpath(join(root, path))
  const inside = relative(root, file)
  const info = await lstat(file)
  if (
    isAbsolute(inside) ||
    inside.split(sep).join('/') !== path ||
    !info.isFile() ||
    (limit !== undefined && info.size > limit)
  )
    throw new AppError('VALIDATION', `Invalid Feature resource: ${path}`)
  return file
}

export function isAuthorManifest(input: unknown): boolean {
  return isObject(input) && 'schemaVersion' in input && input.schemaVersion === 2
}

export async function readAuthorFeature(
  directory: string,
  value: unknown
): Promise<InstalledFeatureDefinition> {
  const author = featureManifestSdk.parse(value)
  if (!featureManifestSdk.satisfiesVersion(DesktopHostApi, author.hostApi))
    throw new AppError('UNAVAILABLE', `Feature requires host API ${author.hostApi}`)
  if (author.contributes?.services?.length)
    throw new AppError('UNAVAILABLE', 'This host does not support third-party background services')
  const root = await realpath(directory)
  for (const page of author.contributes?.pages ?? []) {
    if (extname(page.view).toLowerCase() !== '.html')
      throw new AppError('VALIDATION', `Expected an HTML view: ${page.view}`)
    await resolveFile(root, page.view, 16 * 1024 * 1024)
  }
  const operations: FeatureExportedOperation[] = []
  for (const module of author.runtime?.modules ?? []) {
    const contract = await resolveFile(root, module.contract, 1024 * 1024)
    await resolveFile(root, module.entry)
    const { methods, operations: descriptors } = scriptContractCompiler.compile(
      await readFile(contract, 'utf8'),
      module.module
    )
    for (const api of author.contributes?.api ?? []) {
      if (api.call.module !== module.module) continue
      const operation =
        Object.hasOwn(descriptors, api.call.operation) && descriptors[api.call.operation]
      if (!operation || operation.effects !== 'none' || operation.allowedModes?.includes('execute'))
        throw new AppError(
          'VALIDATION',
          `Public Feature API requires an exported observe-only operation: ${api.id}`
        )
    }
    for (const operation of methods)
      operations.push({ featureId: author.id, module: module.module, operation })
  }
  const { id, name, version, description, prompt, instructions, permissions } = author
  return {
    ...FeatureDefinitionSchema.parse({
      schemaVersion: 1,
      id,
      name,
      version,
      description,
      defaultLocale: author.defaultLocale,
      translations: author.translations,
      prompt,
      instructions,
      permissions,
    }),
    author,
    operations,
  }
}
