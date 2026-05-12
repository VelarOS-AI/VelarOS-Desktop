// 启用 Node 内置的 source map 支持，让 stack trace 在 dev/prod 都能映射回 TS 源码。
// 注：该副作用入口必须在所有业务模块加载之前被 require，否则更早抛出的错误不会带 source map。
process.setSourceMapsEnabled(true)
