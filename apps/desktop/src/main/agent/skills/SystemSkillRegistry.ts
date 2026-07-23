import { computerHelperResolver } from '@velaros/computer-runtime'
import { AppError } from '@velaros/core/error'

import { htmlArtifactSystemSkill } from './bundled/htmlArtifactOutput'
import { BundledSkillCatalog, type BundledSkillCatalogEntry } from './BundledSkillCatalog'

const RegisteredSystemSkills = new Map<string, BundledSkillCatalogEntry>()
let defaultSystemSkillsRegistered = false

function registerSystemSkill(entry: BundledSkillCatalogEntry): void {
  if (BundledSkillCatalog.some((skill) => skill.id === entry.id)) {
    throw new AppError('VALIDATION', `系统技能已存在于内置目录：${entry.id}`)
  }

  const existing = RegisteredSystemSkills.get(entry.id)
  if (existing) {
    if (existing.version === entry.version && existing.content === entry.content) return
    throw new AppError('VALIDATION', `系统技能已注册：${entry.id}`)
  }

  RegisteredSystemSkills.set(entry.id, entry)
}

function registerSystemSkills(entries: readonly BundledSkillCatalogEntry[]): void {
  for (const entry of entries) {
    registerSystemSkill(entry)
  }
}

function registerDefaultSystemSkills(): void {
  if (defaultSystemSkillsRegistered) return
  defaultSystemSkillsRegistered = true

  registerSystemSkill(htmlArtifactSystemSkill)
}

function getSystemSkillCatalog(): readonly BundledSkillCatalogEntry[] {
  registerDefaultSystemSkills()
  return [...BundledSkillCatalog, ...RegisteredSystemSkills.values()].filter(
    (entry) => entry.id !== 'computer-use-desktop-control' || !!computerHelperResolver.resolve()
  )
}

export {
  getSystemSkillCatalog,
  registerDefaultSystemSkills,
  registerSystemSkill,
  registerSystemSkills,
}
