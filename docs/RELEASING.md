# 发布流程

> 返回 [README](../README.md)

本页面向维护者，说明公开版本（大众版）的发布流程与 Release 模板。个人版构建由本机私有输入完成，不进入公开仓库，也不上传到公开 Release。

## 版本号

- Fork 版本号沿用 `-ldm.N` 预发布标识（当前 `0.4.9-ldm.18`）。
- 每次发布前递增：下一次为 `0.4.9-ldm.19`；若已合并上游新基线，则跟随基线（例如 `0.4.13-ldm.1`）。
- 不要复用同一版本号重建 Release：同名标签与资产会被强制覆盖，缓存与校验会混淆。

## 发布前检查

在 `dsh-pet/` 目录执行：

```sh
npm run typecheck
npm test
npm run test:runtime
npm run check:runtime
npx prettier --check .
node scripts/prepack-check.js
```

`prepack-check` 会检查发布清单、素材对齐与个人版标识；CI 的 `test` 工作流会跑类型检查、运行时 lint 与测试。

## 发布步骤

1. 递增 `dsh-pet/package.json` 的版本号。
2. 提交并推送 `main`。
3. 打新标签并推送（`v*` 标签触发 `release-app`，构建 Standalone ZIP 与便携 EXE 并挂到同名 Release）：

   ```sh
   git tag v<version>
   git push fork main
   git push fork v<version>
   ```

4. 等待 `release-app` 完成；CI 只构建 ZIP 与便携 EXE。
5. 构建并上传插件 tgz（CI 不构建）：

   ```sh
   npm run pack:web:public
   gh release upload v<version> dist-app/web-plugin/public/dsh-pet-<version>.tgz --clobber
   ```

6. 需要时上传桥接插件包（`dist-app/bridge-plugin/public/` 下的 ZIP）。
7. 更新 Release 正文（模板见下）。
8. 核验 Release 资产：插件 tgz、Standalone ZIP、便携 EXE、四个桥接 ZIP。

## Release 正文模板

```markdown
### 发行资产

- DSH Pet 插件：`.tgz` 包，可安装到 DSH Web 或 Desktop profile。
- DSH Pet 独立程序：ZIP 解压包和便携 EXE。
- 工作状态桥接插件：DSH、Codex、Claude Code、Antigravity 各自的插件 ZIP。

### 更新

- <本次变更 1>
- <本次变更 2>
```

## 发行身份

- 公开版与个人版共用 `appId: cloud.pc2005.dsh-pet.ldm`；Windows 会将两者视为同一应用，安装其中一个会覆盖另一个。
- 上游的 appId 是 `com.pc2005.dsh-pet`，与 Fork 不同，Fork 可与上游安装共存。
- 若要公开版与个人版并存，需要给个人版单独的 appId；改动会影响已安装应用的识别与升级路径，须单独评估。

## 回滚

- 插件 tgz 与独立程序产物在替换前会备份到 `.local/backups/`（个人版构建脚本自动执行）。
- GitHub Release 资产可用 `gh release upload --clobber` 重新替换；旧标签与 Release 记录保留在 GitHub。
