import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { NumberInput } from '@velaros-ai/ui/primitives/forms/NumberInput'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import {
  SettingsCard,
  type SettingsControlWidth,
  SettingsRow,
  SettingsSection,
} from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import type { ModSettingsField, ModSettingsGroup, ModSettingValue } from '@velaros/ipc'

import type { MessageKey, TranslateParams } from '@/i18n'

import { resolveModSettingsGroupValues } from './modSettingsModel'

/**
 * mod 声明式设置分区的渲染件 —— §十 10.1 的 **T1 档**。
 *
 * mod 交的是**数据**，画的是壳：控件全部取自壳既有的封闭词表（Switch / Select / Input /
 * NumberInput + Settings 版式三件套），mod 没有任何渲染代码进渲染树，因此对**任何信任级**
 * 开放且天然免沙箱。词表不够用是 T2（沙箱 HTML）的活，不是「给 DSL 加个自定义词条」。
 *
 * 配色与版式不给自由度：主题 / 明暗 / 对比度是壳的责任，放开就等于放开无障碍的责任。
 */

interface ModSettingsGroupSectionProps {
  modId: string
  modName: string
  group: ModSettingsGroup
  values: Readonly<Record<string, unknown>>
  onChange: (modId: string, key: string, value: ModSettingValue) => void
  t: (key: MessageKey, params?: TranslateParams) => string
}

/**
 * 字段类型 → 控件槽档位。
 *
 * `text` 是唯一没有固有宽度的一档（Switch / Select / NumberInput 原生尺寸都对），
 * 所以只有它要显式定宽。声明在这里而不是让壳兜底：兜底会盖掉控件自带的宽度。
 */
const ModSettingsFieldControlWidth: Record<ModSettingsField['type'], SettingsControlWidth> = {
  toggle: 'auto',
  select: 'auto',
  number: 'auto',
  text: 'md',
}

function ModSettingsFieldControl({
  field,
  value,
  onChange,
}: {
  field: ModSettingsField
  value: ModSettingValue
  onChange: (value: ModSettingValue) => void
}): ReactElement {
  switch (field.type) {
    case 'toggle':
      return <Switch checked={value as boolean} onCheckedChange={onChange} />
    case 'select':
      return (
        <Select
          value={value as string}
          options={field.options.map((option) => ({
            value: option.value,
            label: option.label,
            ...(option.description ? { description: option.description } : {}),
          }))}
          onChange={onChange}
        />
      )
    case 'text':
      return (
        <Input
          value={value as string}
          {...(field.placeholder ? { placeholder: field.placeholder } : {})}
          {...(field.maxLength === undefined ? {} : { maxLength: field.maxLength })}
          onChange={(event) => onChange(event.target.value)}
        />
      )
    case 'number':
      return (
        <NumberInput
          value={value as number}
          // NumberInput 的区间是必填 prop，而 DSL 里 min/max 可缺省：缺省即「不设限」，
          // 用安全整数边界兜底，绝不因为 mod 没写区间就把控件卡在 0。
          min={field.min ?? Number.MIN_SAFE_INTEGER}
          max={field.max ?? Number.MAX_SAFE_INTEGER}
          {...(field.step === undefined ? {} : { step: field.step })}
          // 整数档从声明里推断：step / default 任一是小数就按小数处理，
          // 否则按整数（控件默认）——不让 mod 多写一个字段来表达显而易见的事。
          integer={Number.isInteger(field.step ?? 1) && Number.isInteger(field.default)}
          onChange={(next) => onChange(next)}
        />
      )
  }
}

export function ModSettingsGroupSection({
  modId,
  modName,
  group,
  values,
  onChange,
  t,
}: ModSettingsGroupSectionProps): ReactElement {
  const resolved = resolveModSettingsGroupValues(group, values)

  return (
    <SettingsSection
      title={group.title}
      // 来源标注：用户视图按功能领域组织，但「这行设置是谁加的」必须一眼可见，
      // 否则卸载一个 mod 后设置区消失会变成无法解释的现象（§3.5 C6 的另一半）。
      description={[group.description, t('settings.modSettingsSource', { mod: modName })]
        .filter((part): part is string => !!part)
        .join(' · ')}
    >
      <SettingsCard>
        {group.fields.map((field) => (
          <SettingsRow
            key={field.key}
            title={field.label}
            {...(field.description ? { description: field.description } : {})}
            control={ModSettingsFieldControlWidth[field.type]}
          >
            <ModSettingsFieldControl
              field={field}
              value={resolved[field.key] as ModSettingValue}
              onChange={(value) => onChange(modId, field.key, value)}
            />
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
