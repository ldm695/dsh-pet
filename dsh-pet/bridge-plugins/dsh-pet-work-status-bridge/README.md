# DSH Pet Work Status Bridge

这是供 **DSH Desktop** 或 **DSH Web** 使用的工作状态桥接插件，将会话和 Agent 工作状态写入 `$DSH_HOME/dsh-pet/work-status-bridge.json`，供 DSH Pet 桌宠应用读取。浏览器客户端还会报告当前选中的会话和窗口焦点，用来判断是否转发通知；焦点信息不会写入桥接文件。

本插件只负责上报工作状态和必要的通知，不渲染桌宠，也不向 DSH Web 注入桌宠覆盖层。桌宠由 DSH Pet Windows 应用显示。

## 多 Agent 分配

- DSH 开始工作时，桌宠应用会从启用「工作状态联动」的空闲桌宠中动态分配一只，并在工作期间保持该绑定。
- DSH 的多个会话、并行 Agent 和子代理会合并为一个客户端状态，因此 DSH 同时最多占用一只桌宠。其他工作状态来源可分别分配空闲桌宠；桌宠不足时，尚未分配的来源等待空位。
- 完成或错误状态最多保留 60 秒以播放结束动画；中断或无法映射的结束状态会清除当前状态。若 DSH 没有发送结束事件，活动状态最多保留两小时。
- 常规工作状态条目中的会话标识经过哈希处理，不保存原始会话标识。通知正文会短暂写入文件，最多保留 15 秒；其中可能包含提问文本、错误说明或权限申请内容。不保存完整会话历史。

## 通知与焦点

DSH Desktop 与 DSH Web 客户端每两秒报告当前选中的会话和窗口焦点，并在选择或焦点变化时立即报告。插件只为近期上报的选中会话转发通知，且 DSH 窗口未聚焦时才会转发；子代理和委派会话不会单独产生通知。完成、失败、权限申请和待回答问题的通知正文会临时写入桥接文件，最多保留 15 秒。DSH Pet 的系统通知开关和通知显示设置还会共同决定是否弹出通知。

桌宠应用分别读取 DSH、Codex、Claude Code 和 Antigravity 的桥接文件；同一来源的多个会话和 Agent 会合并为一个客户端工作状态。

桥接数据协议为 `version: 2`，并要求包含 `agents[]`。请使用当前版本的桌宠应用；旧版单状态桥接文件会被忽略，应用日志会提示更新插件。

## 源码组成

| 文件 | 职责 |
|---|---|
| `index.js` | 注册 DSH 服务、接收事件并维护桥接状态生命周期。 |
| `bridge-writer.js` | 串行原子写入桥接快照，并对持续写入错误告警一次。 |
| `state.js` | 将会话事件映射为桌宠状态，生成脱敏会话键和桥接快照。 |
| `notifications.js` | 判断会话事件通知资格，并映射 DSH 会话和 Agent 错误的通知内容。 |
| `client.js` | 上报当前选中会话与窗口焦点。 |

## 安装到 DSH Desktop 或 DSH Web

按当前使用的 DSH 界面选择对应 profile，并将路径替换为本仓库内此目录的绝对路径：

```powershell
# DSH Desktop
dsh plugin --profile desktop add "D:\path\to\dsh-pet\bridge-plugins\dsh-pet-work-status-bridge"

# DSH Web
dsh plugin --profile web add "D:\path\to\dsh-pet\bridge-plugins\dsh-pet-work-status-bridge"
```

安装或更新后重启对应的 DSH Desktop 或 `dsh web` 进程，并在 DSH Pet 设置中启用「工作状态联动」。`desktop` 与 `web` profile 会写入同一个桥接文件；请只在当前使用的 profile 启用此插件，避免两个 DSH 实例互相覆盖状态。插件版本为 `0.3.0-dsh`。

卸载：

```powershell
# DSH Desktop
dsh plugin --profile desktop remove dsh-pet-work-status-bridge

# DSH Web
dsh plugin --profile web remove dsh-pet-work-status-bridge
```

此桥接插件独立于 DSH Pet 主应用；不需要安装或加载 DSH Pet Web 插件。
