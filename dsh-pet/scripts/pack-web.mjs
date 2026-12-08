#!/usr/bin/env node
/**
 * 为 Web 插件生成公开发行的 npm 包。
 * @module dsh-pet/scripts/pack-web
 */
import { existsSync } from 'node:fs';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webDependencies = ['@andresaya/edge-tts', 'koffi', 'zod'];

const sourceManifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
const artifactRoot = join(projectRoot, 'dist-app', 'web-plugin', 'public');
const stageRoot = await mkdtemp(join(tmpdir(), 'dsh-pet-web-public-'));

try {
  await mkdir(artifactRoot, { recursive: true });
  const stageFiles = [...sourceManifest.files];
  for (const autoIncluded of ['README.md', 'LICENSE']) {
    if (existsSync(join(projectRoot, autoIncluded))) stageFiles.push(autoIncluded);
  }

  for (const relativePath of stageFiles) {
    const sourcePath = join(projectRoot, relativePath);
    if (!existsSync(sourcePath)) throw new Error(`缺少打包文件：${relativePath}`);
    const destinationPath = join(stageRoot, relativePath);
    await mkdir(dirname(destinationPath), { recursive: true });
    await cp(sourcePath, destinationPath, { recursive: true });
  }

  const manifest = structuredClone(sourceManifest);
  delete manifest.devDependencies;
  const packageFiles = new Set(manifest.files);
  manifest.dependencies = Object.fromEntries(
    webDependencies.map((name) => {
      const version = sourceManifest.dependencies[name];
      if (!version) throw new Error(`Web 运行依赖未声明：${name}`);
      return [name, version];
    }),
  );

  // 插件列表图标与默认桌宠头像分开打包。
  const iconSource = join(projectRoot, 'build', 'editions', 'public', 'icon.png');
  if (!existsSync(iconSource)) throw new Error('缺少公开发行图标：build/editions/public/icon.png');
  const packageIconName = 'plugin-icon.png';
  await cp(iconSource, join(stageRoot, 'assets', packageIconName));
  manifest.icon = `assets/${packageIconName}`;
  packageFiles.add(`assets/${packageIconName}`);

  const trayIconSource = join(projectRoot, 'build', 'editions', 'public', 'tray.ico');
  if (!existsSync(trayIconSource)) throw new Error(`缺少公开发行托盘图标：${trayIconSource}`);
  await cp(trayIconSource, join(stageRoot, 'assets', 'tray.ico'));
  packageFiles.add('assets/tray.ico');

  manifest.files = [...packageFiles];
  await writeFile(join(stageRoot, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  if (!process.env.npm_execpath) throw new Error('请通过 npm 运行 Web 插件打包脚本。');
  execFileSync(
    process.execPath,
    [process.env.npm_execpath, 'pack', '--silent', '--ignore-scripts', '--pack-destination', artifactRoot],
    { cwd: stageRoot, stdio: 'inherit' },
  );
  console.log(`[pack:web:public] ${artifactRoot}`);
} finally {
  await rm(stageRoot, { recursive: true, force: true });
}
