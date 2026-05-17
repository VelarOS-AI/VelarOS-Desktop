import { cn } from '@velaros/ui-foundation'

export const StyleUtils = {
  /**
   * Tailwind utility class 合并；统一委托给 `@velaros/ui-foundation` 的 `cn`，避免 renderer 维护第二份 `twMerge(clsx())` 实现。
   * 新代码请直接 `import { cn } from '@velaros/ui-foundation'`，本字段仅为历史调用方保留入口。
   */
  cn,

  /**
   * CSS Module class 拼接，过滤 falsy 值后空格连接。
   * 适合跨模块复用，或不需要绑定 styles 对象的场景。
   *
   * 使用方式：
   *   StyleUtils.cx(styles.root, isActive && styles.active)
   */
  cx: (...classes: Array<string | undefined | false>): string =>
    classes.filter((value) => !!value).join(' '),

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
    (...keys: Array<keyof T | false | undefined>): string =>
      keys.filter((value) => !!value).map((k) => styles[k as keyof T] ?? '').filter((value) => !!value).join(' '),
}
