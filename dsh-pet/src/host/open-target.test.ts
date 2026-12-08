/**
 * 菜单首项按宿主形态自动分派的契约测试（宿主 = DSH 桌面应用 / dsh web / 独立模式）。
 *
 * 需求：三种形态下同一个工具项文案统一为「打开工作台」，点击后的去向分别由宿主形态决定。
 * 判定逻辑已抽成纯函数 {@link resolveOpenTarget}，直接断言行为；两侧装配（宿主注入与 helper 解析）
 * 各自构建、无法互相 import，仍用源码断言守住接线。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveOpenTarget } from './plugin/desktop/spawn.ts';

/** 包内文件源码（守卫用；相对 src/host/ 解析） */
const readSource = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const host =
  readSource('./index.ts') +
  '\n' +
  readSource('./plugin/desktop-helper.ts') +
  '\n' +
  readSource('./plugin/desktop/spawn.ts');
const helperEnvironment = readSource('./plugin/desktop/helper-environment.ts');
/** 主进程源码：main.js 是装配根，行为散在 main/ 下的模块里，守卫要读全份。 */
const mainSource = (dir: string): string =>
  [
    readSource(dir + 'main.js'),
    ...readdirSync(fileURLToPath(new URL(dir + 'main/', import.meta.url)))
      .filter((name) => name.endsWith('.js'))
      .map((name) => readSource(dir + 'main/' + name)),
  ].join('\n');
const main = mainSource('../../runtime/electron-helper/');
const constants = readSource('../../runtime/electron-helper/constants.js');
/** 渲染端宠物本体的源码：已按职责拆成 sprite.js 与 sprite-*.js，守卫要读全份。 */
const sprite = [
  readSource('../../runtime/electron-helper/sprite.js'),
  ...readdirSync(fileURLToPath(new URL('../../runtime/electron-helper/sprite/', import.meta.url))).map((name) =>
    readSource('../../runtime/electron-helper/sprite/' + name),
  ),
].join('\n');
const appMain = readSource('../app/main.ts');
const standaloneContext = readSource('../standalone/context.ts');
const preload = readSource('../../runtime/electron-helper/preload.js');

describe('resolveOpenTarget：形态判定', () => {
  test('Electron 宿主：无论地址指向哪里都是 desktop', () => {
    assert.equal(resolveOpenTarget('http://127.0.0.1:3080/', true), 'desktop');
    assert.equal(
      resolveOpenTarget('http://127.0.0.1:31380/standalone-ai/#token=test-only', true),
      'desktop',
      '桌面应用下不该因为设置页地址被误判成独立模式',
    );
  });

  test('独立模式：地址落在本机设置页 → standalone', () => {
    assert.equal(resolveOpenTarget('http://127.0.0.1:31380/standalone-ai/#token=test-only', false), 'standalone');
  });

  test('web 宿主：站点根地址 → web，不能被顺带判成独立模式', () => {
    assert.equal(
      resolveOpenTarget('http://127.0.0.1:3080/#token=test-only', false),
      'web',
      'dsh web 打开 DSH 站点，菜单仍显示统一的工作台文案',
    );
  });
});

describe('装配接线：活动控制端 → Helper 与渲染端', () => {
  test('宿主：启动形态登记到控制中枢', () => {
    assert.ok(
      /const isDesktopHost = \(\): boolean =>\s+Boolean\(process\.versions\.electron\) && !process\.argv\.slice\(1\)\.some\(\(arg\) => arg\.toLowerCase\(\) === 'web'\)/.test(
        host,
      ),
      'Electron 宿主中的 dsh web CLI 仍必须识别为 Web，不能直接启动 Desktop',
    );
    assert.ok(
      /openTarget: surface,/.test(host) &&
        /openTarget: surface === 'standalone' \? 'standalone' : resolveOpenTarget\(siteUrl, isDesktopHost\(\)\)/.test(
          host,
        ) &&
        /DSH_PET_OPEN_TARGET: input\.openTarget/.test(helperEnvironment),
      '初始 Helper 形态必须与控制端登记一致',
    );
  });

  test('Helper：窗口与渲染端读取当前控制端，而非固定启动形态', () => {
    assert.ok(
      /const currentOpenTarget = \(\) => controlHub\.getAuthority\(\)\?\.openTarget \|\| OPEN_TARGET/.test(main),
      '没有控制端时沿用启动形态，有控制端时切换到其目标',
    );
    assert.ok(/openTarget: currentOpenTarget/.test(main), '新建宠物窗口使用当前控制端目标');
    assert.ok(
      /win\.webContents\.send\('pet:control-authority', \{[\s\S]*?openTarget: authority\?\.openTarget,[\s\S]*?epoch: authority\?\.epoch/.test(
        main,
      ),
      '已存在的宠物窗口收到控制目标与 epoch',
    );
    assert.ok(
      /onControlAuthority\?\.\(\(authority\) =>[\s\S]*?setControlOpenTarget\?\.\(authority\?\.openTarget, authority\?\.epoch\)/.test(
        readSource('../../runtime/electron-helper/renderer.js'),
      ),
      '渲染端在下一次打开菜单时使用新控制目标',
    );
    assert.ok(!/DSH_PET_WORKBENCH_TARGET/.test(host + main), '工作台目标由宿主形态自动决定，不再读取设置项');
  });

  test('Helper 渲染端：控制权切换更新菜单目标，菜单位置保持统一', () => {
    assert.ok(
      /let OPEN_TARGET = OPEN_TARGET_RAW === 'desktop' \|\| OPEN_TARGET_RAW === 'standalone' \? OPEN_TARGET_RAW : 'web';[\s\S]*?function setControlOpenTarget\(value, epoch\) \{[\s\S]*?OPEN_TARGET = nextTarget;[\s\S]*?CONTROL_AUTHORITY_EPOCH = nextEpoch;/.test(
        constants,
      ),
      'constants.js 保留初始目标并接受控制中枢更新',
    );
    assert.match(constants, /window\.__dshPetControlAuthorityRevision \+= 1/);
    assert.match(constants, /sprite\.menuOpen \|\| sprite\.menuOpening\) sprite\.closeMenu\(\)/);
    assert.match(
      sprite,
      /const authorityRevision = window\.__dshPetControlAuthorityRevision;[\s\S]*?const openTarget = OPEN_TARGET;[\s\S]*?authorityRevision !== window\.__dshPetControlAuthorityRevision/,
    );
    assert.ok(
      /\{ desktop: '打开工作台', standalone: '打开工作台', web: '打开工作台' \}/.test(sprite),
      '三种形态使用统一文案',
    );
    assert.ok(
      /label: OPEN_LABEL\[openTarget\],[\s\S]*?action: 'open-site'/.test(sprite),
      '文案由查表决定，但 action 仍是 open-site（另一端只认这个动作名；hint 只是视觉提示，允许夹在中间换行）',
    );
  });

  test('所有形态的入口都在重载配置之后、回到初始位置之前', () => {
    assert.match(
      sprite,
      /\{ label: '重载配置', action: 'reload' \},\s*openItem,\s*\{ label: '回到初始位置', action: 'home' \}/,
      '工作台入口在所有宿主中使用同一位置',
    );
  });

  test('独立模式：App 显式标 standalone，CLI 由地址判定，不另注入形态', () => {
    assert.ok(
      /process\.env\.DSH_PET_OPEN_TARGET = 'standalone'/.test(appMain),
      '独立 App 与 CLI standalone 共用同一设置窗口目标',
    );
    assert.ok(
      !/DSH_PET_OPEN_TARGET/.test(standaloneContext),
      '独立模式伪 ctx 不注入形态：App 归 main.ts，CLI 归 spawn 的地址判定',
    );
  });

  test('右键打开应用与工作台入口按活动控制端分派', () => {
    assert.match(sprite, /label: '打开应用'[\s\S]*?label: 'DSH Desktop', action: 'open-dsh-desktop'/);
    assert.match(sprite, /label: 'DSH Web', action: 'open-dsh-web'/);
    assert.match(preload, /openDshDesktop\(\)[\s\S]*?pet:open-dsh-desktop/);
    assert.match(preload, /openDshWeb\(\)[\s\S]*?pet:open-dsh-web/);
    assert.match(main, /ipcMain\.on\('pet:open-dsh-desktop'/);
    assert.match(
      main,
      /ipcMain\.on\('pet:open-dsh-web'[\s\S]*?resolveDshWebUrl\(\{ openTarget: getOpenTarget\(\), env: process\.env \}\)[\s\S]*?dshWebLauncher\.open\(target\)/,
    );
    assert.match(main, /const getOpenTarget = \(\) => getAuthority\(\)\?\.openTarget \|\| openTarget/);
    assert.match(main, /const authorityClientId = authority\?\.clientId/);
    assert.match(main, /const authorityEpoch = authority\?\.epoch/);
    assert.match(main, /const authoritySettingsUrl = authority\?\.settingsUrl/);
    assert.match(main, /isDesktopRunning\(\)\.then\(\(desktopRunning\) => \{\s*if \(!stillCurrent\(\)\) return;/);
    assert.match(
      main,
      /const activeOpenTarget = getOpenTarget\(\);[\s\S]*?if \(activeOpenTarget === 'standalone'\)[\s\S]*?settingsWindow\.open\(url[\s\S]*?if \(activeOpenTarget === 'web'\)[\s\S]*?isDesktopRunning\(\)[\s\S]*?if \(activeOpenTarget === 'desktop'\)[\s\S]*?focusDesktopApp\(\)/,
    );
  });
});
