import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'

import { FeatureActivationPreferences } from './FeatureActivationPreferences'
import { featureStoragePaths } from './FeatureStoragePaths'

const ProfileResource = z.strictObject({ profile: z.enum(['lite', 'pro']) })
const CoreResource = z.strictObject({ schemaVersion: z.literal(1) })

function readMediaMarker(path: string): unknown {
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (!entry) return undefined
  if (!entry.isFile()) throw new AppError('VALIDATION', `Invalid Desktop media marker: ${path}`)
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** 完整介质可初始化规格；共享核心只能打开这个数据根已有的首装记录。 */
export function openDesktopFeaturePreferences(
  dataRoot: string,
  resources: LooseOptional<string>,
  developmentProfile = process.env.VELAROS_DESKTOP_PROFILE
): FeatureActivationPreferences {
  const file = featureStoragePaths(dataRoot).activation
  if (!resources)
    return new FeatureActivationPreferences(file, developmentProfile === 'lite' ? 'lite' : 'pro')
  const installer = readMediaMarker(join(resources, 'desktop-profile.json'))
  const core = readMediaMarker(join(resources, 'desktop-core.json'))
  if (core !== undefined) {
    CoreResource.parse(core)
    if (installer !== undefined)
      throw new AppError('VALIDATION', 'Desktop media has both installer and core markers')
    return new FeatureActivationPreferences(file)
  }
  const profile = installer === undefined ? 'pro' : ProfileResource.parse(installer).profile
  return new FeatureActivationPreferences(file, profile)
}
