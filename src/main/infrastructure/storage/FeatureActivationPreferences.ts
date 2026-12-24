import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

const State = z
  .object({
    version: z.literal(1),
    profile: z.enum(['lite', 'pro']),
    overrides: z.record(z.string(), z.boolean()),
    seeded: z.array(z.string()).default([]),
  })
  .strict()

function checkDirectory(file: string): void {
  const entry = lstatSync(dirname(file), { throwIfNoEntry: false })
  if (entry && !entry.isDirectory())
    throw new AppError('SECURITY', 'Feature preferences require a real features directory')
}

/** 独立保存用户启停选择与首装预设。替换桌面安装包、卸载或升级能力均不重置开关。 */
export class FeatureActivationPreferences {
  private state: z.infer<typeof State>

  public constructor(
    private readonly file: string,
    initialProfile?: 'lite' | 'pro'
  ) {
    checkDirectory(file)
    const entry = lstatSync(file, { throwIfNoEntry: false })
    if (!entry) {
      if (!initialProfile)
        throw new AppError('UNAVAILABLE', 'Desktop core requires an existing installation profile')
      this.state = { version: 1, profile: initialProfile, overrides: {}, seeded: [] }
      this.save(this.state)
      return
    }
    if (!entry.isFile()) throw new AppError('SECURITY', 'Invalid feature preferences file')
    const handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const opened = fstatSync(handle)
      if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino)
        throw new AppError('SECURITY', 'Feature preferences changed while opening')
      this.state = State.parse(JSON.parse(readFileSync(handle, 'utf8')))
    } finally {
      closeSync(handle)
    }
  }

  private save(state: z.infer<typeof State>): void {
    checkDirectory(this.file)
    writeJsonFileAtomicallySync(this.file, state, { mode: 0o600 })
    this.state = state
  }

  public needsSeed(id: string): boolean {
    return this.state.profile === 'pro' && !this.state.seeded.includes(id)
  }

  public finishSeed(id: string): void {
    if (!this.needsSeed(id)) return
    this.save({ ...this.state, seeded: [...this.state.seeded, id] })
  }

  public get profile(): 'lite' | 'pro' {
    return this.state.profile
  }

  public enabled(id: string, initiallyEnabled: boolean): boolean {
    return Object.hasOwn(this.state.overrides, id) ? this.state.overrides[id]! : initiallyEnabled
  }

  public setEnabled(id: string, enabled: boolean): void {
    this.save({ ...this.state, overrides: { ...this.state.overrides, [id]: enabled } })
  }
}
