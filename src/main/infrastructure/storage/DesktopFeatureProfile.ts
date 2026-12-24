import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'

import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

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

/** 完整介质确立数据根的首装规格。无记录的核心仅以 Lite 运行，保留完整介质修复入口。 */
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
  }
  const initial = installer === undefined ? 'pro' : ProfileResource.parse(installer).profile
  const identity = join(dataRoot, 'desktop-profile.json')
  const stored = readMediaMarker(identity)
  if (stored !== undefined)
    return new FeatureActivationPreferences(file, ProfileResource.parse(stored).profile)
  if (core !== undefined) return new FeatureActivationPreferences(file, 'lite', false)
  const preferences = new FeatureActivationPreferences(file, initial)
  writeJsonFileAtomicallySync(identity, { profile: initial }, { mode: 0o600 })
  return preferences
}
