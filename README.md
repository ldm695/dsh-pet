# DSH Pet

本仓库维护 **DSH Pet Fork**：基于 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 的独立开发版本，包含持续维护的桌面端、Web 插件和 Standalone 改进。上游项目与本 Fork 的发行内容可能不同。

- 面向公开用户的桌宠插件和独立程序发布在本仓库的 [GitHub Releases](https://github.com/ldm695/dsh-pet/releases)。
- npm 上的 `dsh-pet` 是上游包；安装它不会获得本 Fork 尚未合并或发布的改动。Fork 版本的安装方式见[安装指南](INSTALL.md)。

## 公开发行版

[GitHub Releases](https://github.com/ldm695/dsh-pet/releases) 提供 DSH Pet 插件和独立程序。独立程序提供 ZIP 解压包和便携 EXE；桌宠插件提供 DSH 可安装的 `.tgz` 包。

下载和安装步骤见[安装指南](INSTALL.md)，最新版本请查看 [GitHub Releases](https://github.com/ldm695/dsh-pet/releases/latest)。

## 文档导航

| 文档                                 | 内容                                                      |
| ------------------------------------ | --------------------------------------------------------- |
| [安装与运行](INSTALL.md)             | DSH Web/Desktop 插件安装、源码安装、Standalone 启动与打包 |
| [功能说明](FEATURES.md)              | 插件能力、桌面运行特性与动画预览                          |
| [配置指南](CONFIG.md)                | 设置页、配置文件、多个桌宠和 pet pack                     |
| [从零制作桌宠](MAKE-YOUR-OWN-PET.md) | 动画提示词、素材处理、第三方桌宠包和发布                  |
| [HTTP API](API.md)                   | 本地 HTTP 接口说明                                        |
| [Cordis 服务](CORDIS.md)             | DSH 插件服务契约                                          |
| [OpenAPI 规范](openapi.yaml)         | 可导入 Swagger UI 或 Postman 的 HTTP API 定义             |
| [Fork 版本差异](FORK_FEATURES.md)    | 本 Fork 相对上游的功能差异                                |

## 项目简介

桌宠可运行于 DSH Web 页面、DSH Desktop 透明桌面窗口或 Standalone。支持动画、拖拽与物理交互、多桌宠、余额显示、碎碎念和对话、语音、待办、睡眠、天气，以及 DSH 和其他 Harness 的工作状态联动。动画与配置可扩展，也可以按制作指南生成新素材或添加 pet pack。

<p align="center">
  <img src="dsh-pet/assets/preview/gongzuozhuangtai-manglu-dianan.gif" width="220" alt="桌宠动画预览" />
</p>

### 动画与表情素材

桌宠内置大量动画与互动表情，可在对话、碎碎念和通知中随机使用。素材格式与自制方式见[从零制作桌宠](MAKE-YOUR-OWN-PET.md)。

<p align="center">
  <img src="dsh-pet/assets/preview/beishubiao-tuozhuai-xuankong-fankui.gif" width="220" alt="拖拽悬空反馈" />
  <img src="dsh-pet/assets/preview/beiluoye-yanmo.gif" width="220" alt="熬夜摸鱼" />
</p>

<p align="center">
  <img src="dsh-pet/assets/memes/吃白饭的大肥鱼.png" width="150" alt="吃白饭的大肥鱼" />
  <img src="dsh-pet/assets/memes/大的要来啦.png" width="150" alt="大的要来啦" />
  <img src="dsh-pet/assets/memes/深度睡眠.png" width="150" alt="深度睡眠" />
  <img src="dsh-pet/assets/memes/大烧货.png" width="150" alt="大烧货" />
</p>

## 开发与反馈

源码安装和本地构建步骤见[安装指南](INSTALL.md)。维护代码时按职责与状态归属划分模块，保留现有入口、接口和运行方式；若拆分会扩大依赖面或分散同一生命周期状态，则保持相关逻辑协作。问题反馈与功能建议请使用本仓库的 [Issues](https://github.com/ldm695/dsh-pet/issues)。提交 Fork 修改前，可先查看 [当前差异](FORK_FEATURES.md) 与 Git 提交历史。

## 上游与许可

本 Fork 基于 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)。代码许可见 [LICENSE](LICENSE)；动画素材及角色形象按上游项目声明的许可与署名要求使用，详情请阅读 [上游许可说明](https://github.com/PC2005-cloud/dsh-pet#许可)。
