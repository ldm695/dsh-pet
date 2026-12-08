# dsh-pet-work-status-bridge（Antigravity 工作流）

这是供 **Antigravity** 使用的工作状态桥接插件，将当前对话的工作状态同步到 DSH Pet 桌宠。插件通过原生生命周期钩子（`hooks.json`）上报状态，不更改工具权限。插件版本为 `0.3.0-antigravity`。

## 状态映射

| Antigravity 事件 | 条件 | 桌宠状态 |
| --- | --- | --- |
| `SessionStart` | 新会话开始 | 清理该会话残留状态（空闲） |
| `PreInvocation` | 模型开始思考 | `thinking` |
| `PostToolUse` | 工具执行完成 | `working` |
| `PostInvocation` | 本轮工具批次完成，准备汇总/继续 | `result` |
| `Stop` | `fullyIdle === false`（仍有子代理或后台任务运行） | 保持 `working`（不提前庆祝） |
| `Stop` | `NO_TOOL_CALL` / `TERMINAL_STEP_TYPE` / `INJECTED_RESPONSE`（且 `fullyIdle !== false`） | `success`（保留 10s） |
| `Stop` | `ERROR` / `MAX_INVOCATIONS` / `MAX_TOKEN_BUDGET_EXCEEDED` | `error`（保留 10s） |
| `Stop` | `USER_CANCELED` | 立即清回空闲 |

> 说明：
> - 本插件刻意不注册 `PreToolUse`（Antigravity 的 `PreToolUse` 强制要求权限 `decision`），从而保证完全不干预或削弱任何工具审批弹窗。
> - 桌宠宿主会将同一客户端（`antigravity`）下的多个并行对话折叠为唯一 1 只桌宠槽位，并按“进行中优先于终态”合并；多个 Antigravity 对话并行或仍有后台任务未结束（`fullyIdle === false`）时，不会提前切到完成态。

## 源码组成

| 文件 | 职责 |
|---|---|
| `hooks/bridge.cjs` | 接收 Antigravity 钩子输入，协调快照持久化与心跳进程。 |
| `hooks/bridge-storage.cjs` | 读取和原子写入桥接快照，并管理跨进程更新锁。 |
| `hooks/status-state.cjs` | 应用 Antigravity 事件转移、维护会话状态并生成桥接协议投影。 |

## 桥接文件路径与环境变量

- 默认写入 `<DSH_HOME>/dsh-pet/antigravity-work-status-bridge.json`（`DSH_HOME` 缺省为 `~/.dsh`）。
- 可通过 `ANTIGRAVITY_PET_BRIDGE_PATH` 指定完整桥接文件路径。
- 诊断日志写入 `PLUGIN_DATA/bridge.log`（缺省回退到 `<DSH_HOME>/dsh-pet/dsh-pet-work-status-bridge-antigravity/bridge.log`），仅记录事件名、状态与错误码，不记录用户输入或工具参数。

## 安装方式

将本目录复制到 Antigravity 全局插件目录即可跨所有工作区自动生效：

- Windows：`%USERPROFILE%\.gemini\config\plugins\antigravity-pet-work-status-bridge\`
- macOS / Linux：`~/.gemini/config/plugins/antigravity-pet-work-status-bridge/`

安装后可在 Antigravity 的 Customizations 页面中随时开启或关闭。
