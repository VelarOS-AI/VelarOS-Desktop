# 账号设备席位（登录上限 / 官网管理 / 安全下线）

> 状态：现行。2026-07 落地，横跨 VelarOS-Cloud、VelarOS-Desktop、VelarOS-Website 三仓。

## 产品规则

Desktop 登录设备按账号分配席位：

- 有效永久版账号最多同时登录 **2 台**设备。
- 其他普通账号最多同时登录 **1 台**设备。
- 官方账号不限制设备数量。

新设备登录达到上限时，Cloud 返回 `409 DESKTOP_OFFLINE_SEAT_OCCUPIED`，不会自动下线任何已有设备。Desktop 显示设备冲突弹窗，右侧图标直接打开官网 `/account/devices`；用户在官网手动移除旧设备后，再回到客户端重试登录。

同一设备重新登录只替换这台设备自己的旧 session family，不占用新席位，也不会影响账号中的其他设备。Website 会话不参与 Desktop 设备上限。

## 契约（三仓单源）

**登录请求设备字段**（`/v1/auth/password/session` 与 `/v1/auth/google/desktop/session` body）：

- `deviceName?: string`（不超过 120 字符；Desktop 使用去掉 `.local` 等尾缀的主机名）
- `devicePlatform?: string`（macOS / Windows / Linux）

达到设备上限时响应示例：

```json
{
  "error": {
    "code": "DESKTOP_OFFLINE_SEAT_OCCUPIED",
    "message": "当前账号的登录设备已达上限，请前往账号设备管理下线不再使用的设备。",
    "details": {
      "maxDevices": 1,
      "occupiedDevices": [
        {
          "deviceId": "…",
          "deviceName": "MacBook Pro",
          "platform": "macOS",
          "lastSeenAt": "…"
        }
      ]
    }
  }
}
```

**设备管理端点**（bearer 与官网 cookie 双认证）：

- `GET /v1/account/devices` → `{ devices: DesktopDeviceView[], deviceLimit: number | null }`。`null` 表示官方账号不限设备；设备字段包含 `current`、`sessionActive`、`holdsOfflineSeat` 与 `offlineSeatExpiresAt`。
- `POST /v1/account/devices/revoke`，body `{ deviceId }` → 吊销该设备 session family、释放离线席位并删除设备登记。

设备被官网移除后，Cloud 对该设备的 access/refresh token 返回：

```json
{
  "error": {
    "code": "AUTHENTICATION_REQUIRED",
    "details": { "reason": "desktop_device_revoked" }
  }
}
```

同一设备重新登录导致旧 family 失效时仍使用 `desktop_session_replaced`，用于区分用户主动下线与本机旧会话刷新。

## Desktop 安全中断

Desktop 把 `desktop_device_revoked` 映射为 `DEVICE_REVOKED`。主进程一旦确认会话被下线，会先锁定认证运行时并立即：

1. 吊销已认证 Hook 连接；
2. 暂停定时任务调度；
3. 中断所有活跃 Agent 执行与对话生成；
4. 停止 Workbench 终端；
5. 强制终止受管后台进程；
6. 清除本地登录态，renderer 显示一次全局提示并回到登录页。

主进程每分钟核验一次 Cloud 会话；任何需要认证的真实操作也会立即触发同一中断链路。客户端离线时，服务端无法召回已经签发到本地的离线租约，因此完全断网的设备最多仍可使用到本地签名租约过期；重新联网或发起 Cloud 请求后会立刻下线。

## 三仓落点

**VelarOS-Cloud**

- `migrations/0045_desktop_device_seat_limits.sql`：占座表改为 `(account_id, device_id)` 复合主键，并为认证会话增加可识别的撤销原因。
- `SqliteDesktopDeviceSeatPolicy`：统一解析普通、永久版与官方账号的设备上限。
- `IssueAccountSession` / `SqliteDesktopOfflineLeaseStore`：原子预占设备席位；达到上限拒绝新设备；同设备登录只替换本设备旧 family。
- `ManageDesktopDevices`：列出设备上限与状态，手动移除时写入 `desktop_device_revoked`。

**VelarOS-Desktop**

- `CloudSignInForm`：冲突弹窗不再提供抢占确认，只提供官网设备管理入口。
- `CloudAccountService` / `HttpClient`：登录只上报本机设备身份；识别席位冲突和设备撤销原因。
- `CloudAuthenticatedRuntimeController` 与主进程服务组合根：统一执行安全中断，再返回登录页。

**VelarOS-Website**

- `/account/devices` 展示设备名、平台、最后活跃、会话与离线席位状态，以及当前账号已用/总席位数。
- 移除按钮明确提示该设备上的对话和任务会被安全中断。

## 验证重点

- 普通账号：A 登录后 B 登录得到 409，A 的 access/refresh token 仍有效。
- 永久版：A、B 可共存，C 得到 409，A/B 均不被自动下线。
- 官方账号：多个设备均可登录。
- 官网移除 A：A 的 access/refresh token 均返回 `desktop_device_revoked`，席位立即释放；B 随后可登录。
- Desktop 收到撤销后：对话、执行、定时任务、Hook、Workbench 终端和后台进程停止，出现全局提示并返回登录页。
