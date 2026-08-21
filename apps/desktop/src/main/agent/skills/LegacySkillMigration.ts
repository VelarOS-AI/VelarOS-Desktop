import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { SkillFileStore } from '@velaros-ai/agent'
import { isArray } from '@velaros-ai/core'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'

import { WorkspaceSpaceKindValues } from '../../../shared/capabilities/DesktopCapabilityScopes'
import { storagePathService } from '../../storage/core/PathService'

/**
 * 一次性迁移：旧「配置式 skill」（settings.json 里 system.skills.entries）→ 技能文件。
 *
 * 强类型配置已不再包含 skills 段，所以这里直接读原始 settings.json；
 * SkillFileStore 内部用 marker 文件保证只迁移一次，旧字段留在文件里无害。
 */
function migrateLegacyConfigSkills(store: SkillFileStore): void {
  let parsed: unknown
  try {
    parsed = JSON.parse(
      readFileSync(join(storagePathService.getConfigDir(), 'settings.json'), 'utf8')
    )
  } catch {
    // arch-guard:silent-catch-ok 旧 settings.json 缺席/损坏即无可迁移项，静默跳过是迁移语义
    return
  }

  const entries = asRecord(asRecord(asRecord(parsed)?.system)?.skills)?.entries
  if (!isArray(entries) || entries.length === 0) return

  store.migrateLegacyEntries(
    entries.map((entry) => asRecord(entry) ?? {}),
    WorkspaceSpaceKindValues
  )
}

export { migrateLegacyConfigSkills }
