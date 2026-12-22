// 优先展示随简历保存的图片。缺图或解码失败按模板标识分配，既有成员保留图集编号。
import { type ReactElement, useState } from 'react'

import { isString } from '@velaros-ai/velaros/core'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'

import portraits from '@/assets/people/avatars/portrait-atlas.webp'

import styles from '@/styles/features/people/PersonAvatar.module.css'

const cx = StyleUtils.bindCx(styles)
const Columns = 4
const AtlasSize = Columns * Columns

function localPortrait(seed: string): number {
  let hash = 0
  for (const character of seed) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return 1 + (hash % AtlasSize)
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
  const standalone = isString(portrait) && portrait !== failed
  const tile = (isString(portrait) || portrait > AtlasSize ? localPortrait(seed) : portrait) - 1
  return (
    <img
      src={standalone ? portrait : portraits}
      onError={standalone ? () => setFailed(portrait) : undefined}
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
