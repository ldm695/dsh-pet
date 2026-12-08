import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gitRoot = resolve(
  execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: projectRoot,
    encoding: 'utf8',
  }).trim(),
);
const pluginsFlagIndex = process.argv.indexOf('--plugins');
const pluginsArg =
  process.argv.find((arg) => arg.startsWith('--plugins='))?.slice('--plugins='.length) ??
  (pluginsFlagIndex >= 0 ? process.argv[pluginsFlagIndex + 1] : undefined);
const releaseRoot = join(projectRoot, 'release', 'bridge-plugin-variants');
const buildId = new Date().toISOString().replaceAll(/[-:.TZ]/g, '');
const outputRoot = join(releaseRoot, buildId);

const plugins = [
  {
    directory: 'dsh-pet-work-status-bridge',
    source: join(projectRoot, 'bridge-plugins', 'dsh-pet-work-status-bridge'),
    manifest: 'package.json',
    publicFiles: [
      'package.json',
      'index.js',
      'bridge-writer.js',
      'state.js',
      'notifications.js',
      'client.js',
      'cordis.patch.yml',
      'icon.png',
      'README.md',
    ],
    editionIcon: 'icon.png',
    getVersion: (manifest) => manifest.version,
  },
  {
    directory: 'codex-pet-work-status-bridge',
    source: join(projectRoot, 'bridge-plugins', 'codex-pet-work-status-bridge'),
    manifest: join('.codex-plugin', 'plugin.json'),
    publicFiles: [
      'README.md',
      '.codex-plugin/plugin.json',
      'hooks/hooks.json',
      'hooks/bridge.cjs',
      'hooks/bridge-storage.cjs',
      'hooks/status-state.cjs',
    ],
    editionIcon: 'assets/icon.png',
    marketplace: {
      path: '.agents/plugins/marketplace.json',
      contents: {
        name: 'dsh-pet',
        plugins: [
          {
            name: 'dsh-pet-work-status-bridge',
            source: { source: 'local', path: './codex-pet-work-status-bridge-public' },
            policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
          },
        ],
      },
    },
    setEditionIconMetadata(manifest) {
      manifest.interface ??= {};
      manifest.interface.composerIcon = './assets/icon.png';
      manifest.interface.logo = './assets/icon.png';
    },
    getVersion: (manifest) => manifest.version,
  },
  {
    directory: 'claude-code-pet-work-status-bridge',
    source: join(projectRoot, 'bridge-plugins', 'claude-code-pet-work-status-bridge'),
    manifest: join('.claude-plugin', 'plugin.json'),
    publicFiles: [
      'README.md',
      '.claude-plugin/plugin.json',
      'hooks/hooks.json',
      'hooks/bridge.cjs',
      'hooks/bridge-storage.cjs',
      'hooks/status-state.cjs',
      'hooks/transcript-records.cjs',
      'hooks/transcript-watcher.cjs',
    ],
    editionIcon: 'icon.png',
    marketplace: {
      path: '.claude-plugin/marketplace.json',
      contents: {
        name: 'dsh-pet',
        owner: { name: 'DSH Pet' },
        plugins: [
          {
            name: 'dsh-pet-work-status-bridge-claude-code',
            source: './claude-code-pet-work-status-bridge-public',
            description: '同步 Claude Code 会话与并行子代理的工作状态到 DSH Pet 桌宠。',
          },
        ],
      },
    },
    setEditionIconMetadata(manifest) {
      manifest.icon = './icon.png';
    },
    getVersion: (manifest) => manifest.version,
  },
  {
    directory: 'antigravity-pet-work-status-bridge',
    source: join(projectRoot, 'bridge-plugins', 'antigravity-pet-work-status-bridge'),
    manifest: 'plugin.json',
    publicFiles: [
      'README.md',
      'plugin.json',
      'hooks.json',
      'hooks/bridge.cjs',
      'hooks/bridge-storage.cjs',
      'hooks/status-state.cjs',
      'assets/logo.png',
    ],
    editionIcon: 'assets/logo.png',
    setEditionIconMetadata(manifest) {
      manifest.logo = 'assets/logo.png';
    },
    getVersion: (manifest) => manifest.version,
  },
];
const requestedPlugins = pluginsArg
  ?.split(',')
  .map((name) => name.trim())
  .filter(Boolean);
const selectedPlugins = requestedPlugins
  ? plugins.filter((plugin) => requestedPlugins.includes(plugin.directory))
  : plugins;
if (requestedPlugins && selectedPlugins.length !== new Set(requestedPlugins).size) {
  throw new Error(`Unknown or duplicate plugin selection: ${pluginsArg}`);
}

async function assertTrackedPublicFile(sourceRoot, relativePath) {
  const sourcePath = join(sourceRoot, relativePath);
  const repoRelativePath = relative(gitRoot, sourcePath);
  if (!repoRelativePath || repoRelativePath === '..' || repoRelativePath.startsWith(`..${sep}`)) {
    throw new Error(`Public plugin file escapes the repository: ${relativePath}`);
  }

  const indexEntry = execFileSync(
    'git',
    ['ls-files', '--stage', '--error-unmatch', '--', repoRelativePath.split(sep).join('/')],
    { cwd: gitRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
  const match = indexEntry.match(/^([0-7]{6}) [0-9a-f]+ 0\t/);
  if (!match || !['100644', '100755'].includes(match[1])) {
    throw new Error(`Public plugin file must be a tracked regular file: ${repoRelativePath}`);
  }

  const segments = repoRelativePath.split(sep);
  let currentPath = gitRoot;
  for (const [index, segment] of segments.entries()) {
    currentPath = join(currentPath, segment);
    const info = await lstat(currentPath);
    const isFile = index === segments.length - 1;
    if (info.isSymbolicLink() || (isFile ? !info.isFile() || info.nlink > 1 : !info.isDirectory())) {
      throw new Error(`Public plugin file has an unsafe path or file type: ${repoRelativePath}`);
    }
  }

  return sourcePath;
}

async function copyPublicFiles(plugin, destination) {
  for (const relativePath of plugin.publicFiles) {
    const sourcePath = await assertTrackedPublicFile(plugin.source, relativePath);
    const destinationPath = join(destination, relativePath);
    await mkdir(dirname(destinationPath), { recursive: true });
    await cp(sourcePath, destinationPath, { force: false, errorOnExist: true });
  }
}

async function replaceEditionIcon(sourcePath, destinationPath) {
  const info = await lstat(sourcePath);
  if (info.isSymbolicLink() || !info.isFile() || info.nlink > 1) {
    throw new Error(`Edition icon must be a regular file: ${sourcePath}`);
  }
  await cp(sourcePath, destinationPath, { force: true });
}

async function assertPublicStageContents(stagedPlugin, plugin) {
  const expectedFiles = new Set(plugin.publicFiles);

  const actualFiles = [];
  async function visit(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        throw new Error(`Public plugin staging contains a symbolic link: ${relativePath}`);
      }
      if (entry.isDirectory()) {
        await visit(join(directory, entry.name), relativePath);
      } else if (entry.isFile()) {
        actualFiles.push(relativePath);
      } else {
        throw new Error(`Public plugin staging contains an unsupported entry: ${relativePath}`);
      }
    }
  }

  await visit(stagedPlugin);
  const unexpected = actualFiles.filter((file) => !expectedFiles.has(file));
  const missing = [...expectedFiles].filter((file) => !actualFiles.includes(file));
  if (unexpected.length || missing.length) {
    throw new Error(
      `Public plugin staging file list mismatch for ${plugin.directory}; ` +
        `unexpected: ${unexpected.join(', ') || '(none)'}; ` +
        `missing: ${missing.join(', ') || '(none)'}`,
    );
  }
}

await mkdir(releaseRoot, { recursive: true });
await mkdir(outputRoot, { recursive: false });

for (const plugin of selectedPlugins) {
  const stageRoot = await mkdtemp(join(tmpdir(), 'dsh-pet-bridge-plugin-'));
  try {
    const archiveDirectory = `${plugin.directory}-public`;
    const stagedPlugin = join(stageRoot, archiveDirectory);
    await mkdir(stagedPlugin, { recursive: false });
    await copyPublicFiles(plugin, stagedPlugin);
    const iconSource = join(projectRoot, 'build', 'editions', 'public', 'icon.png');
    const editionIconPath = join(stagedPlugin, plugin.editionIcon);
    await mkdir(dirname(editionIconPath), { recursive: true });
    await replaceEditionIcon(iconSource, editionIconPath);
    const manifest = JSON.parse(await readFile(join(stagedPlugin, plugin.manifest), 'utf8'));
    plugin.setEditionIconMetadata?.(manifest);
    if (plugin.setEditionIconMetadata) {
      const manifestPath = join(stagedPlugin, plugin.manifest);
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const version = plugin.getVersion(manifest);
    await assertPublicStageContents(stagedPlugin, {
      ...plugin,
      publicFiles: [...plugin.publicFiles, plugin.editionIcon],
    });

    const installSource = join(outputRoot, archiveDirectory);
    await cp(stagedPlugin, installSource, { recursive: true, force: false, errorOnExist: true });
    const archivePath = join(outputRoot, `${plugin.directory}-public-${version}.zip`);

    execFileSync('tar', ['-a', '-c', '-f', archivePath, '-C', stageRoot, archiveDirectory], { stdio: 'inherit' });
    console.log(`[package:bridge-plugins] ${archivePath}`);
    console.log(`[package:bridge-plugins] install source: ${installSource}`);
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}

for (const plugin of selectedPlugins) {
  if (!plugin.marketplace) continue;
  const marketplacePath = join(outputRoot, plugin.marketplace.path);
  await mkdir(dirname(marketplacePath), { recursive: true });
  await writeFile(marketplacePath, `${JSON.stringify(plugin.marketplace.contents, null, 2)}\n`);
}

console.log(`[package:bridge-plugins] Complete. Output: ${outputRoot}`);
