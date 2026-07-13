# 聊天存储格式迁移

## 不变量

Desktop 业务代码只读写 `CHAT_STORAGE_FORMAT_VERSION` 对应的当前格式，不在 `ChatStateStore`、renderer hydrate 或 folder registry 中增加历史协议分支。旧格式理解能力只存在于独立发布的签名 WASM 转换器。

`storage/chat/storage-format.json` 是稳定引导头：

```json
{
  "schemaVersion": 1,
  "formatVersion": 6,
  "state": "ready",
  "appVersion": "0.6.0",
  "updatedAt": "2026-07-12T12:00:00.000Z"
}
```

该文件只决定是否进入迁移，不承载聊天内容，也不是历史聊天解析协议。从当前 v6 开始，任何破坏性格式升级都必须同时递增 `CHAT_STORAGE_FORMAT_VERSION` 和当前 manifest schema。

## 更新后的启动顺序

```text
Electron ready
  -> 读取稳定格式头
  -> 版本一致：创建业务服务并 hydrate
  -> 版本落后：显示独立迁移加载页
       -> Cloud 解析迁移图
       -> 复制只读备份
       -> 下载并验签 WASM
       -> 逐版本本地转换
       -> 当前版本校验器验收
       -> 同卷原子替换 storage/chat
  -> 创建业务服务并 hydrate
```

迁移发生在 `MainComposition`、`ChatStateStore` 和 renderer 创建之前，所以不会等用户进入聊天后才发现数据不兼容。加载页进度条下面显示 `数据迁移中 XX%`，百分比来自真实阶段。

## 串位保护

每个步骤签名绑定以下字段：

```json
[
  "velaros-storage-migration",
  1,
  "chat-v6-v7",
  6,
  7,
  "1.0.0",
  1,
  "release-2026",
  "darwin-arm64",
  "chat-v6-v7-darwin-arm64.wasm",
  "<sha256>",
  123456
]
```

依次对应协议域、清单 schema、转换器 id、源格式、目标格式、转换器版本、运行器协议版本、签名 key、平台、文件、hash 和大小。客户端还会检查：

- 第一步源版本必须等于本地格式头；
- 每一步源版本必须等于上一步目标版本；
- 最后一步必须到达当前格式；
- 平台、文件大小、SHA-256、Ed25519 签名必须全部匹配；
- WASM 输出格式头必须精确等于该步目标版本；
- `runnerProtocolVersion` 当前固定为 1，不匹配绝不执行。

因此多次升级只会按服务端返回的完整路径执行，例如 `6 -> 7 -> 8`，不会把 v6 脚本用在 v7 数据上。

## 隔离与隐私

转换器在 Worker 中通过 WASI preview1 运行，只提供 `/source` 和 `/destination` 两个预打开目录，不提供网络或其它 Desktop 宿主 API。Cloud 只下发公开转换器和迁移计划，聊天内容、附件与工具结果不上传。

WASM 必须导出 WASI `_start`，并接受以下只读参数约定：

```text
--source=/source
--destination=/destination
--source-version=<精确源版本>
--target-version=<精确目标版本>
```

转换器只能向 `/destination` 写入完整的新格式树，并在根部生成目标版本的 `storage-format.json`；不得原地修改 `/source`，也不得依赖进程环境变量。

可信 Ed25519 SPKI 公钥通过 `VELAROS_STORAGE_MIGRATION_PUBLIC_KEYS_JSON` 固化到 Desktop 发布环境。私钥只能在离线产物签名环境中存在，不能部署到 Cloud。

## 失败、回滚与不可用会话

迁移开始前会把完整旧 chat 根复制到 `storage/chat-migration-backups/<backupId>`。每一步都写入 staging，绝不原地修改。最终结果通过当前版本校验后才进行同卷 rename；切换失败会恢复原目录。

网络、验签、运行超时、输出版本串位或当前格式校验失败时：

1. 原始数据继续保留在备份目录；
2. 安装一个当前格式的 degraded shell，避免新版客户端卡死或误读旧数据；
3. 每个源 session 目录映射成 `availability: migration-failed` 的不可用会话；
4. 侧边栏显示“历史会话暂不可用”，禁止选择、添加工作区或写入；
5. 格式头记录 `state: degraded`、`sourceVersion` 和 `backupId`；
6. 后续启动从同一备份自动重试迁移。

转换器能够处理部分数据时，应自行逐会话隔离失败：成功会话输出当前 manifest，失败会话输出不可用 folder 占位。这样单个损坏会话不会阻断其余记录升级。

## 发布清单

破坏性存储升级必须同时完成：

1. 为所有发布平台构建 `vN -> vN+1` WASM；
2. 使用 Cloud 的 `storage-migration:sign` 离线签名；
3. 上传到 release 的 `storage-migrations/` 目录并更新 manifest；
4. 先部署 Cloud manifest，再发布包含新 `CHAT_STORAGE_FORMAT_VERSION` 的 Desktop；
5. 用至少一份真实脱敏旧数据验证成功、单会话失败、网络失败、错包、超时和原子切换恢复。

若转换器尚未发布，不得发布破坏性 Desktop 存储版本。
