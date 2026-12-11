# 技术债与平台妥协登记

本文件登记为完成功能而保留的临时/兼容实现。每条必须包含根因、标准方案不可行的原因、替代方案、风险、移除或复查条件、验证方式。没有移除条件的妥协不允许长期存在。

## Windows 通知身份（HKCU AppUserModelId）

- **位置**：`runtime/electron-helper/main/notification-identity.js`
- **根因**：Windows 通知卡片左上角的应用图标由 AUMID 对应的应用身份决定；Helper 以 `electron.exe` 运行，没有注册身份时会回退到 Electron 默认图标。
- **标准方案为何不可行**：打包后的应用资源在 `app.asar` 内，Windows Shell 无法读取其中的图标；Electron 也没有提供直接设置通知身份图标的 API。
- **替代方案**：写 `HKCU\Software\Classes\AppUserModelId\<AUMID>` 的 `DisplayName` / `IconUri`，图标从应用图标物化到 `$DSH_HOME/dsh-pet/notification-icons/` 后引用；注册表写入失败时可选启用隐藏快捷方式 fallback（`DSH_PET_NOTIFICATION_SHORTCUT_FALLBACK=1`）。
- **风险**：会在当前用户注册表留下 AUMID 项；快捷方式 fallback 会创建隐藏 `.lnk`；`reg.exe`/`attrib.exe` 可能被安全软件拦截；Windows 按登录会话缓存图标，换图后可能需要注销或重启。
- **移除或复查条件**：Electron 提供官方通知身份图标 API，或安装器统一注册 AUMID 后，删除本模块的注册表写入与快捷方式 fallback。每次升级 Electron 大版本时复查。
- **个人版名称注入**：公开源码只保留 `DSH Pet` 默认值。独立程序自动按自身 EXE 名推导（如个人版自定义的可执行文件名），无需私有改动；插件模式的 Helper 是 `electron.exe`，需在私有 package.json 写入 `dshPetProductName`，或设置 `DSH_PET_PRODUCT_NAME`。个人版私有构建已在插件清单与独立程序 `extraMetadata` 中写入该字段（2026-12-11 实测独立程序与插件模式的通知显示名均正确）。公开包不得出现个人版品牌字面量（prepack 按私有字段与环境变量扫描并阻断）。
- **验证方式**：`scripts/tests/notification-identity.test.mjs`；实机检查注册表 `IconUri` 指向真实文件并触发一条 Helper 通知。

## Electron 默认快捷方式清理（Electron.lnk）

- **位置**：`notification-identity.js` 的 `removeDefaultElectronShortcut` 与 `installWindowsNotificationIdentity`
- **根因**：Electron 在 Windows 显示通知时会创建或重建开始菜单里的 `Electron.lnk`（target 为 `electron.exe`、无参数、描述为 `Electron`），导致开始菜单出现无关条目。
- **标准方案为何不可行**：这是 Electron 运行时行为，应用侧没有开关；删除后又会在下一次通知时重建。
- **替代方案**：启动时清理一次，通知显示后延迟清理一次，并在运行期间每 3 秒清理一次；只删除 target 精确匹配本机 Electron 运行时、参数为空、描述为 `Electron` 的条目，其它快捷方式不动。
- **风险**：每 3 秒一次的文件检查带来轻微开销；极端情况下可能在两次清理之间短暂可见。
- **移除或复查条件**：Electron 不再创建默认 `Electron.lnk`，或应用改为安装器注册 AUMID 后，删除周期清理。
- **验证方式**：`scripts/tests/notification-identity.test.mjs` 的清理测试；实机删除 `Electron.lnk` 后触发通知，确认文件被清理。

## 通知专用早退参数（--dsh-pet-notification-only）

- **位置**：`notification-identity.js`（`NOTIFICATION_ONLY_FLAG`）、`runtime/electron-helper/main.js`、`src/app/main.ts`
- **根因**：快捷方式 fallback 需要让 Windows 通过特定入口激活通知身份；若入口直接启动应用，会打开主界面。
- **标准方案为何不可行**：Electron 的 Toast 激活需要显式处理器；当前只要求显示通知，不实现点击激活。
- **替代方案**：入口检测到该参数后立即退出，不创建窗口、托盘或服务。
- **风险**：参数契约跨三个文件重复；有源码守卫测试保证一致。
- **移除或复查条件**：删除快捷方式 fallback，或接入正式的 `Notification.handleActivation` 后，移除早退参数。
- **验证方式**：`scripts/tests/notification-identity.test.mjs` 的参数一致性测试；手工用 `electron.exe main.js --dsh-pet-notification-only` 确认立即退出。
