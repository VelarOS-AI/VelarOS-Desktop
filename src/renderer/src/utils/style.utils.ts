import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export const StyleUtils = {
  /** Tailwind utility class 合并，自动去重冲突（用于直接写 Tailwind 的场景） */
  cn: (...inputs: ClassValue[]): string => twMerge(clsx(inputs)),

  /**
   * CSS Module class 拼接，过滤 falsy 值后空格连接。
   * 适合跨模块复用，或不需要绑定 styles 对象的场景。
   *
   * 使用方式：
   *   StyleUtils.cx(styles.root, isActive && styles.active)
   */
  cx: (...classes: (string | undefined | false | null)[]): string =>
    classes.filter(Boolean).join(' '),

  /**
   * 将 CSS Module styles 对象绑定，返回一个只需传 key 字符串的 cx 函数。
   * 在组件顶层调用一次，之后直接用 key 名即可，无需重复写 styles.xxx。
   * 传入不存在的 key 时 TypeScript 会报错。
   *
   * 使用方式：
   *   const cx = StyleUtils.bindCx(styles)
   *   className={cx('root', isActive && 'active', collapsed && 'collapsed')}
   *   className={cx('item', isActive ? 'active' : 'inactive')}
   */
  bindCx: <T extends Record<string, string>>(styles: T) =>
    (...keys: (keyof T | false | undefined | null)[]): string =>
      keys.filter(Boolean).map((k) => styles[k as keyof T] ?? '').filter(Boolean).join(' '),
}
