#!/usr/bin/env node
/**
 * 打包公开发行的桌宠应用，是 electron-builder 的薄封装。
 * 不使用 portable 自解压壳与 NSIS 安装包。
 * 不下载 Electron：默认只认本机已解压目录，找不到就明确失败，避免本地开发被静默拉走一百多兆；
 * 只有设了 DSH_PET_ALLOW_ELECTRON_DOWNLOAD=1 才交回 electron-builder 自行下载（CI 用）。
 * 打包二进制统一走 npmmirror 镜像，因为本机 github.com 不通。
 * @module dsh-pet/scripts/dist
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

/** Electron 可执行文件相对解压目录的路径（按平台）。 */
const ELECTRON_REL =
  process.platform === 'win32'
    ? 'electron.exe'
    : process.platform === 'darwin'
      ? join('Electron.app', 'Contents', 'MacOS', 'Electron')
      : 'electron';

/**
 * 解析本机 Electron 解压目录，一个字节都不下载。
 *
 * 候选依次是 DSH_PET_ELECTRON_DIST、DSH_PET_ELECTRON_PATH 所在目录、$DSH_HOME/electron；
 * 本机都没有时：开了允许下载就返回 undefined（不传 electronDist），否则直接退出进程。
 *
 * @returns 解压目录，或 undefined（交给 electron-builder 下载）。
 */
function resolveElectronDist() {
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  const candidates = [
    process.env.DSH_PET_ELECTRON_DIST,
    process.env.DSH_PET_ELECTRON_PATH ? dirname(process.env.DSH_PET_ELECTRON_PATH) : undefined,
    join(dshHome, 'electron'),
  ].filter((value) => Boolean(value));
  for (const dir of candidates) {
    if (existsSync(join(dir, ELECTRON_REL))) return dir;
  }
  if (process.env.DSH_PET_ALLOW_ELECTRON_DOWNLOAD === '1') {
    console.warn('[dist] 本机没有 Electron 解压目录，交给 electron-builder 下载（CI 模式）。');
    return undefined;
  }
  console.error(
    '[dist] 找不到本机 Electron 解压目录。先跑 `npm run ensure:electron`，' +
      '或设置 DSH_PET_ELECTRON_DIST 指向解压目录。',
  );
  process.exit(1);
}

const target = process.argv[2];
if (target !== undefined && target !== 'dir' && target !== 'zip') {
  console.error(`[dist] 未知目标：${target}（可省略以使用配置目标，或传 dir / zip）`);
  process.exit(2);
}

const electronDist = resolveElectronDist();
/** mirror 默认 npmmirror：本机 github.com 不通；CI 上可用环境变量覆盖成官方源 */
const env = {
  ...process.env,
  ELECTRON_BUILDER_BINARIES_MIRROR:
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/',
  ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
  // 不自动发现代码签名身份：本机没有证书，跳过签名探测，免得打包末尾才失败
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
};
// 有本地解压目录时才禁止 Electron 下载；CI 的回退路径反过来必须允许下载
if (electronDist) {
  env.DSH_PET_ELECTRON_DIST = electronDist;
  env.ELECTRON_SKIP_BINARY_DOWNLOAD = '1';
} else {
  delete env.DSH_PET_ELECTRON_DIST;
  delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
}

console.log(`[dist] electron dist: ${electronDist ?? '(无 → 由 electron-builder 下载)'}`);
const config = join(root, 'electron-builder.yml');
const standaloneOutput = join(root, 'dist-app', 'standalone', 'public');
console.log('[dist] edition:       public (DSH Pet)');
console.log(`[dist] config:        ${config}`);
console.log(`[dist] target:        ${target ?? '(配置默认)'}`);
const stageDir = join(root, 'dist-app', 'standalone', '.koffi-stage');

/**
 * 打包期剥离了 node_modules，但 Windows 全屏/最大化避让检测依赖原生模块 koffi。
 * 将 koffi 最小运行时（4 个 JS 文件 + 当前平台原生 koffi.node）暂存到 dist-app/standalone/.koffi-stage，
 * 由 electron-builder 分别打进 app.asar/node_modules/koffi 与 resources/koffi/<platform>_<arch>/。
 */
function stageKoffiRuntime() {
  rmSync(stageDir, { recursive: true, force: true });
  const rootRequire = createRequire(join(root, 'package.json'));
  const koffiEntryPath = rootRequire.resolve('koffi');
  const koffiDir = dirname(koffiEntryPath);
  const koffiRequire = createRequire(koffiEntryPath);

  const jsDest = join(stageDir, 'js');
  for (const rel of ['package.json', 'index.cjs', 'src/koffi/index.cjs', 'src/koffi/src/static.cjs']) {
    const src = join(koffiDir, rel);
    const dst = join(jsDest, rel);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
  }

  const triplet = `${process.platform}_${process.arch}`;
  const pkgName = `@koromix/koffi-${process.platform}-${process.arch}`;
  let nativeNode = join(koffiDir, 'build', 'koffi', triplet, 'koffi.node');
  if (!existsSync(nativeNode)) {
    const nativeDir = dirname(koffiRequire.resolve(pkgName));
    const candidates = [join(nativeDir, triplet, 'koffi.node'), join(nativeDir, 'koffi.node')];
    nativeNode = candidates.find((candidate) => existsSync(candidate)) ?? nativeNode;
  }
  if (!existsSync(nativeNode)) {
    throw new Error(`[dist] 找不到原生 koffi.node（尝试了 ${pkgName} 与 build/koffi/${triplet}）`);
  }
  const nativeDest = join(stageDir, 'native', triplet, 'koffi.node');
  mkdirSync(dirname(nativeDest), { recursive: true });
  copyFileSync(nativeNode, nativeDest);
  console.log(`[dist] staged koffi:   ${triplet} (${nativeNode})`);
}

stageKoffiRuntime();

// 直接调用 electron-builder 的 CLI 文件而不经 `pnpm exec`：安装路径可能含单引号，
// 走 shell 传参会被切碎；node 直接 spawn 没有这层转义问题。
const cli = join(root, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
const args = [cli, '--config', config];
if (target) args.push('--win', target);
if (electronDist) args.push(`--config.electronDist=${electronDist}`);
const child = spawn(process.execPath, args, {
  cwd: root,
  env,
  stdio: 'inherit',
});
child.on('exit', (code) => {
  rmSync(stageDir, { recursive: true, force: true });
  if (code === 0) {
    mkdirSync(standaloneOutput, { recursive: true });
    console.log('[dist] releaseEligible: true');
  }
  process.exit(code ?? 0);
});
