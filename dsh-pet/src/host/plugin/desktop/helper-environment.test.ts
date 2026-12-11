import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHelperEnvironment } from './helper-environment.ts';

describe('Desktop Helper 启动环境映射', () => {
  const base = {
    configUrl: 'http://127.0.0.1:3080/api/config',
    siteUrl: 'http://127.0.0.1:3080/',
    openTarget: 'web' as const,
    displayName: 'DSH Web',
    appIcon: 'C:/profile/dsh-pet/assets/plugin-icon.png',
    standaloneFallback: false,
    pets: [{ id: 'main', size: 462 }],
    displayPriority: 'always-on-top',
    stageMode: 'per-pet',
    hardwareAcceleration: '0',
  };

  it('将宿主与桌宠配置映射到 Helper 环境', () => {
    assert.deepEqual(createHelperEnvironment(base), {
      DSH_PET_CONFIG_URL: base.configUrl,
      DSH_PET_SITE_URL: base.siteUrl,
      DSH_PET_OPEN_TARGET: 'web',
      DSH_PET_DISPLAY_NAME: 'DSH Web',
      DSH_PET_APP_ICON: base.appIcon,
      DSH_PET_SCALE: '1',
      DSH_PET_BRIDGE: '1',
      DSH_PET_PETS: '[{"id":"main","size":462}]',
      DSH_PET_DISPLAY_PRIORITY: 'always-on-top',
      DSH_PET_STAGE_MODE: 'per-pet',
      DSH_PET_HW_ACCEL: '0',
    });
  });

  it('保留独立运行降级标记', () => {
    const env = createHelperEnvironment({
      ...base,
      openTarget: 'standalone',
      standaloneFallback: true,
    });

    assert.equal(env.DSH_PET_IN_PROCESS, undefined);
    assert.equal(env.DSH_PET_APP_MODE, '0');
  });

  it('将已判定的窗口模式和渲染设置原样传给 Helper', () => {
    const env = createHelperEnvironment({
      ...base,
      stageMode: 'stage',
      hardwareAcceleration: '1',
    });

    assert.equal(env.DSH_PET_STAGE_MODE, 'stage');
    assert.equal(env.DSH_PET_HW_ACCEL, '1');
  });

  it('注入丢失运行实例时的旧活动端，供新 Helper 补发通知', () => {
    const env = createHelperEnvironment({
      ...base,
      pendingHandoffFrom: 'standalone',
    });

    assert.equal(env.DSH_PET_PENDING_HANDOFF_FROM, 'standalone');
  });

  it('没有待发切换时不写 pending 环境变量', () => {
    const env = createHelperEnvironment(base);
    assert.equal(env.DSH_PET_PENDING_HANDOFF_FROM, undefined);
  });
});
