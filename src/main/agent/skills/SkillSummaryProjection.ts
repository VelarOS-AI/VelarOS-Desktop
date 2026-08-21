import type { SkillFileRecord } from '@velaros-ai/agent'

import type { DesktopSkillSummary } from '@velaros/ipc'

import type { BundledSkillCatalogEntry } from './BundledSkillProvider'
import type { ModSkillCatalogEntry } from './ModSkillProvider'

function toLocalSkillSummary(record: SkillFileRecord): DesktopSkillSummary {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    version: record.version,
    updatedAt: record.updatedAt,
    sourceKind: 'global',
    userVisible: true,
    enabled: record.enabled,
    toggleable: true,
    deletable: true,
    revealable: true,
    capabilityScopes: [...record.spaces],
  }
}

/**
 * mod 技能的摘要：**可停用**、不可删、不可定位文件。
 *
 * 启停给到技能页是刻意的（贡献级停用是一等概念）：mod 级 `enabled` 回答「装没装 / 加不加载」，
 * 贡献级 disabled 回答「这一条要不要用」，两者是包含关系不是竞争关系——一个多技能 mod 里
 * 「停用这条技能」与「停用整个 mod」本来就是两件事。此前这里写死 `toggleable: false`，
 * 于是从技能市场装来的技能想临时关掉，用户得先学会「原来技能是 mod」，再去被文档自己称作
 * 高级视图的 mod 注册表里翻那个 id——「不给普通用户强加 mod 心智」的裁决在最日常的动作上失守。
 *
 * 删除 / 定位文件仍归 mod 生命周期：那两件事动的是安装物，技能页不该有第二套安装器。
 */
function toModSkillSummary(entry: ModSkillCatalogEntry): DesktopSkillSummary {
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    version: null,
    updatedAt: 0,
    sourceKind: 'plugin',
    sourceModId: entry.modId,
    userVisible: entry.userVisible,
    enabled: entry.enabled,
    toggleable: true,
    deletable: false,
    revealable: false,
    capabilityScopes: [...entry.capabilityScopes],
  }
}

/**
 * 随包内置技能的摘要：**可停用**、不可删、不可定位文件。
 *
 * 与 mod 技能同形，理由却不同：mod 的删除归 mod 生命周期，随包的删除**根本不存在**——文件在
 * 应用包里（打包后在 asar 内），技能页不该画一个必然失败的按钮。定位文件同理。
 * 停用照常给：内置意味着不用装，不意味着关不掉；开关落用户技能仓库的状态文件。
 */
function toBundledSkillSummary(entry: BundledSkillCatalogEntry): DesktopSkillSummary {
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    version: entry.version,
    updatedAt: entry.updatedAt,
    sourceKind: 'builtin',
    userVisible: true,
    enabled: entry.enabled,
    toggleable: true,
    deletable: false,
    revealable: false,
    capabilityScopes: [...entry.spaces],
  }
}

export { toBundledSkillSummary, toLocalSkillSummary, toModSkillSummary }
