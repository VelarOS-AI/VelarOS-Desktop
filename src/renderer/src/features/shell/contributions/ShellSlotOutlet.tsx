import type { ReactElement, ReactNode } from 'react'

import type { ModShellSlotId } from '@velaros/ipc'

import { RenderErrorBoundary, renderErrorSelfHealPort } from '@components/shell/RenderErrorBoundary'

import { ModNativeContent } from './ModNativeContent'
import { readShellSlotOwner, type ShellSlotProps } from './shellSlotRegistry'

/**
 * 槽位解析点 —— 壳的装配点在**官方实现外面**包的那一层（蓝图 §十 10.5）。
 *
 * ```
 * <ShellSlotOutlet slotId="message.codeBlock" props={...}>
 *   <OfficialCodeBlock ... />   ← 官方实现零改动，作为 children 传进来
 * </ShellSlotOutlet>
 * ```
 *
 * 三条语义：
 *  - **没人替换 → 直接渲染官方件**（零开销、零包装）；
 *  - **有 owner → 渲染替换件**，props 按契约传（`ModShellSlotPropsById`）；
 *  - **替换件崩了 / 装不出来 → 回落官方实现**（铁律3：边界降级 = 回落官方，不是空白）。
 *    装载期的 Suspense 占位同样是官方件——用户不该看到一次「先空一下再冒出来」的闪烁。
 *
 * **为什么官方实现是 children 而不是注册表里的一条**：自食狗粮（10.6）在这里的正确读法是
 * 「内置件与替换件走同一个解析点」，不是「把内置件也塞进注册表」。内置件是**默认值**，
 * 默认值放在调用点比放在表里更难被误删。
 */

interface ShellSlotOutletProps<TSlot extends ModShellSlotId> {
  slotId: TSlot
  /** 交给替换件的 props（契约形状；官方件用自己的 props，不受此约束）。 */
  props: ShellSlotProps<TSlot>
  /** 官方默认实现。 */
  children: ReactNode
}

export function ShellSlotOutlet<TSlot extends ModShellSlotId>({
  slotId,
  props,
  children,
}: ShellSlotOutletProps<TSlot>): ReactElement {
  const owner = readShellSlotOwner(slotId)
  if (!owner) return <>{children}</>

  const official = <>{children}</>
  return (
    <RenderErrorBoundary
      scope={`shell-slot:${slotId}:${owner.source.modId}`}
      selfHeal={renderErrorSelfHealPort}
      resetKeys={[owner, props]}
      fallback={() => official}
    >
      <ModNativeContent
        module={owner.module}
        modId={owner.source.modId}
        componentProps={{ ...props }}
        fallback={official}
      />
    </RenderErrorBoundary>
  )
}
