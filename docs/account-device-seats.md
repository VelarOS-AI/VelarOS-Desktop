# 账号设备座位模型（登录抢占 / 设备管理 / 离线租约）

> 状态：现行。2026-07 落地，横跨 VelarOS-Cloud、VelarOS-Desktop、VelarOS-Website 三仓。

## 解决什么问题

账号授权是"每账号一个离线座位"（`desktop_offline_lease_claims`，account_id 主键）。旧设计里座位只有两条释放路径：原设备显式退出登录，或离线租约硬过期（当时 14 天）。用户在电脑 A 登录后直接卸载软件（或硬盘损坏、系统重装），座位就永久卡死——换机登录一律 409 `DESKTOP_OFFLINE_SEAT_OCCUPIED`，最长干等两周。

**设计原则：座位释放绝不能依赖旧设备配合。** 商业授权软件的标准三件套，全部落地：

1. **登录抢占（踢下线）**：新设备登录撞座位时，不再只是拒绝，而是告知占用设备信息并允许一键"下线原设备并登录"。
2. **短租约自愈**：离线租约硬过期从 14 天压到 7 天（可配置），设备失联后座位最长 7 天自动释放。
3. **官网设备管理页**：`/account/devices` 列出登录设备（名称/平台/最后活跃/座位状态），可自助移除——不依赖任何一台装着 App 的机器就能解锁。

抢占的已知妥协：被踢设备若一直断网，可凭手里已签发的离线租约用到租约耗尽（有界双开，上限 `maxOfflineActiveSeconds` 活跃时长）。这是全行业标准折衷；服务端无法"召回"已签发的自证签名租约。

## 契约（三仓单源）

**登录请求新增字段**（`/v1/auth/password/session` 与 `/v1/auth/google/desktop/session` body）：
- `deviceName?: string`（≤120 字符，桌面端传 `os.hostname()` 去掉 `.local` 尾缀）
- `devicePlatform?: string`（macOS / Windows / Linux）
- `takeover?: boolean`（true = 强占座位；旧桌面会话照旧被 `replaceAccountAudience` 吊销）

**撞座位错误信封新增 `details`**：
```json
{ "error": { "code": "DESKTOP_OFFLINE_SEAT_OCCUPIED", "message": "…", "requestId": "…",
  "details": { "occupiedBy": { "deviceName": "旧 MacBook Pro", "platform": "macOS", "lastSeenAt": "…" } } } }
```
桌面端 HttpClient 把 `details` 装进 AppError 的 `context`（可跨 IPC），登录表单据此渲染抢占确认面板。

**设备管理端点**（bearer 与官网 cookie 双认证，同一路由）：
- `GET /v1/account/devices` → `{ devices: DesktopDeviceView[] }`，字段含 `current`（请求方带 `X-VelarOS-Device-Id` 时匹配）、`sessionActive`（最近登录 family 仍存活）、`holdsOfflineSeat` + `offlineSeatExpiresAt`。
- `POST /v1/account/devices/revoke` body `{ deviceId }` → 吊销该设备 session family + 释放占座行 + 删设备记录。

**租约参数**（Cloud 服务端 env，`.env.example` 有注释）：
`VELAROS_OFFLINE_LEASE_REVALIDATE_ACTIVE_SECONDS`（默认 6h 活跃）/ `VELAROS_OFFLINE_LEASE_MAX_OFFLINE_ACTIVE_SECONDS`（默认 72h 活跃）/ `VELAROS_OFFLINE_LEASE_HARD_LIFETIME_DAYS`（默认 **7 天**，原硬编码 14 天）。

## 三仓改动落点

**VelarOS-Cloud**：
- `migrations/0040_desktop_devices.sql`：设备登记表（名称/平台/最近 family/首末活跃），隐私删除链路已同步清理该表与占座表。
- `modules/identities`：`SqliteDesktopDeviceRegistry`（登记/心跳/列表/删除）、`DesktopOfflineLeaseStore` 增 `takeover` 分支 + `findClaim`/`releaseDevice`、`IssueAccountSession` 撞座时查占用设备回填 `details`、`ManageDesktopDevices` 应用类。
- handler：登录/Google 路由解析设备字段；`/v1/account/runtime` 每次签租约顺手 `touch` 最后活跃；两个新设备端点。
- 测试：`tests/identities/{singleDesktopSession,desktopOfflineLeaseStore,manageDesktopDevices}.test.ts`。

**VelarOS-Desktop**：
- 登录抢占 UI：[CloudSignInForm.tsx](../src/renderer/src/runtime/account/CloudSignInForm.tsx) 撞座位改内联确认面板（占用设备名/平台/最后活跃 + "下线原设备并登录"），密码与 Google 两条路都支持；`resolveCloudSeatConflict` 在 [cloudSignInRejection.pure.ts](../src/renderer/src/runtime/account/cloudSignInRejection.pure.ts)。
- 设备元数据上报：[CloudAccountService.ts](../src/main/account/CloudAccountService.ts) `describeThisDevice()`。
- **设备身份存活**：[CloudAccountTokenStore.ts](../src/main/storage/account/CloudAccountTokenStore.ts) 新装机的 deviceId 优先从系统机器码（macOS `IOPlatformUUID` / Windows `MachineGuid` / Linux `machine-id`）SHA-256 派生成 UUIDv4 形状——同机卸载重装收敛到同一座位，不再吃新座位。已有存储态的 deviceId 保持不变（迁移兼容）；机器码不可得时回退随机 UUID。
- IPC：`Account_SignIn` 增 `takeover`，`Account_SignInGoogle` 从 void 改 `{ takeover?: boolean }`。

**VelarOS-Website**：`/account/devices` 设备管理页（`src/pages/DevicesPage.tsx`）+ header 下拉入口 + `/account` 入口卡；`cloudClient.listAccountDevices/revokeAccountDevice`。

## 验证状态（2026-07-16）

- Cloud `bun run check` 全绿（322 测试）；本地起真实服务后 HTTP 级 E2E 九步全过：A 登录占座（7 天租约）→ B 撞 409（details 带 A 的设备名与最后活跃）→ B takeover 200 → A 旧 token 401 → 租约转移到 B → 设备列表状态全对 → 官网式 revoke → 列表收敛。
- Desktop `bun run check` 全绿；机器码派生在本机验证（稳定且过服务端 UUIDv4 正则）。Website `npm run typecheck` 绿。
- **未真机驱动**：桌面登录表单的抢占面板 UI、官网设备页的浏览器实测（需要第二台设备/新 deviceId 场景），下次发版前建议人工过一遍。

## 遗留与后续方向

- admin 封号 / billing 退款的按账号吊销令牌处**不清理**占座行（封号后本来就登录不进，行会自然过期）；如果将来做"解封即用"需补清理。
- 目前仍是"1 个离线座位 + 单桌面会话"。若将来放宽为"N 台设备绑定 + M 并发活跃"（Office/Adobe/JetBrains 模式），设备登记表和端点无需改动，只动 `desktop_offline_lease_claims` 的主键与判定。
- 桌面端设置页可以加一个只读的"我的设备"入口（复用 `GET /v1/account/devices`），未做。
