# VelarOS Desktop 服务层规则

> 本文件只放 `src/main/**`、`src/preload/**`、IPC、共享协议边界相关的硬性约束。  
> 通用规则见 [rules.md](./rules.md)，工程组织说明见 [engineering.md](./engineering.md)。

## 命名与文件名

- `src/main/**` 下除 `index.*` 外统一使用 `PascalCase.ts`
- `src/preload/**` 下除 `index.*` 外统一使用 `PascalCase.ts`
- 服务、domain、repository、runtime、store、helper、transport 统一使用清晰的语义命名
- 不使用 `Support`、`Manager2`、`NewXxx`、`TempXxx` 这类弱语义名字

## `main` 层硬规则

- 有状态、负责编排或生命周期的核心模块优先使用 `class`
- 不使用伪静态模块
- 不把核心能力写成 `static class`
- 不再默认使用 `getXxxService()` 这类惰性单例工厂
- 不在构造函数里用默认参数偷偷注入全局实例
- 依赖装配放到更外层的组合入口，显式传入构造函数
- `bootstrap` 是主进程对象图的唯一组合入口
- `service / domain / storage / tools` 默认只导出类或显式契约，不导出预装配全局实例

## IPC / Shared 边界

- 所有 IPC channel 只在 `src/shared/types/` 中定义
- 渲染层不得直接依赖 `main`
- 两端共用的类型、常量、工具统一放 `src/shared/`
- `src/shared/` 不依赖 `main` 或 `renderer`
- preload 只做安全桥接，不承载业务规则

## Tool / Agent 约束

- tool 只负责 schema、权限声明和调用 service/domain
- tool 不直接拼 SQL
- tool 不持有长期业务状态
- tool 默认按功能分类组织，不直接把整包工具一次性暴露给模型
- 模型先看工具地图，再按需开启额外工具分类
- agent runtime 不直接依赖 renderer 视图状态
- 编码类工具修改工作区后，必须保留 inspection / diff / verification 链路

## Storage / 基础设施约束

- `storage/core` 只放基础设施，不承载业务决策
- repository/store 默认只做数据读写和基础转换
- 向量检索、检索策略、重建策略放在 `domain`
- 不把路径、数据库、registry 做成隐藏全局入口

## 日志与错误

- 服务层日志默认使用全局 `Log.tag(...)`
- 不在业务代码里直接写文件日志或远程上报
- 应用错误优先使用统一错误模型，不直接把底层异常透传到 IPC
