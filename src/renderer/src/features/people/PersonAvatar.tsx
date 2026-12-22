// 公开岗位使用简历指定的头像。本地简历按模板身份稳定分配，改名和复制不改变头像。
import { type ReactElement, useState } from 'react'

import { isString } from '@velaros-ai/velaros/core'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'

import embeddedEngineer from '@/assets/people/avatars/embedded-engineer.webp'
import portraits from '@/assets/people/avatars/portrait-atlas.webp'

import styles from '@/styles/features/people/PersonAvatar.module.css'

const cx = StyleUtils.bindCx(styles)
const Columns = 4
const StandalonePortraits = new Map([[17, embeddedEngineer]])

function localPortrait(seed: string): number {
  let hash = 0
  for (const character of seed) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return 1 + (hash % 16)
}

export function PersonAvatar({
  seed,
  portrait = localPortrait(seed),
  size = 'sm',
}: {
  seed: string
  portrait?: number | string
  size?: 'sm' | 'md' | 'lg'
}): ReactElement {
  const [failed, setFailed] = useState<Nullable<string>>(null)
  const source = isString(portrait) ? portrait : StandalonePortraits.get(portrait)
  const standalone = source !== undefined && source !== failed
  const tile = (isString(portrait) || source ? localPortrait(seed) : portrait) - 1
  return (
    <img
      src={standalone ? source : portraits}
      onError={standalone ? () => setFailed(source) : undefined}
      data-column={tile % Columns}
      data-row={Math.floor(tile / Columns)}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      className={cx(
        'avatar',
        !standalone && 'atlas',
        size === 'sm' && 'sm',
        size === 'md' && 'md',
        size === 'lg' && 'lg'
      )}
    />
  )
}
