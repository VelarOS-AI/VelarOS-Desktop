// 用途：声明只供本机自安装流程使用、禁止进入 VelarOS 远端发布的插件元数据。
const AirJellyInjectorLocalPlugin = Object.freeze({
  id: 'airjelly-injector',
  dir: 'airjelly-injector',
  version: '0.1.0',
})

export { AirJellyInjectorLocalPlugin }
