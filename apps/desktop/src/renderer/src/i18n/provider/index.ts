/**
 * 渲染层组合入口。产品组件统一从 `@/i18n` 读取 hook；只有运行时根节点挂载这里的 Provider，
 * 避免会话与 UI 依赖进入普通消费入口的模块图。
 */
export { I18nProvider, StaticI18nProvider } from '../core/I18nProvider'
