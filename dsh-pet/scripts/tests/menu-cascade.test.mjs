import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { rolldown } from 'rolldown';
import { fileURLToPath } from 'node:url';

let browser;
let fixture;

before(async () => {
  const bundle = await rolldown({
    input: fileURLToPath(new URL('./menu-cascade.fixture.ts', import.meta.url)),
    platform: 'browser',
  });
  const result = await bundle.generate({ format: 'iife' });
  fixture = result.output[0].code;
  await bundle.close();
  browser = await chromium.launch();
});

after(async () => browser?.close());

test('三级菜单空间不足时扩展视口重排，关闭时恢复窗口空间', async () => {
  const page = await browser.newPage({ viewport: { width: 650, height: 850 } });
  await page.setContent(`<style>
    body { margin: 0; }
    .dsh-pet-menu { position: fixed; inset: 0 auto auto 0; z-index: 1000; }
    .dsh-pet-menu-column { position: absolute; box-sizing: border-box; width: 225px; background: #222; }
    .dsh-pet-menu-item { box-sizing: border-box; height: 40px; padding: 8px; }
  </style>`);
  await page.addScriptTag({ content: fixture });
  const result = await page.evaluate(async () => {
    let expanded = false;
    let expandCalls = 0;
    let restoreCalls = 0;
    let actionCalls = 0;
    const mount = window.mountContextMenu;
    const menu = mount({
      tree: [{ label: '动作', children: [{ label: '时节', children: [{ label: '春' }, { label: '夏' }] }] }],
      x: 180,
      y: 100,
      onAction: () => actionCalls++,
      onClose: async () => {
        if (expanded) {
          expanded = false;
          restoreCalls++;
        }
      },
      clamp: { x: 0, y: 0, w: 650, h: 850 },
      expandForSubmenu: async () => {
        expandCalls++;
        expanded = true;
        return { x: 0, y: 0, w: 900, h: 850 };
      },
      restoreSubmenuSpace: async () => {
        if (expanded) {
          expanded = false;
          restoreCalls++;
        }
      },
    });
    document.body.append(menu.el);
    const columns = () => [...document.querySelectorAll('.dsh-pet-menu-column')];
    columns()[0].querySelector('.dsh-pet-menu-item').dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    columns()[1].querySelector('.dsh-pet-menu-item').dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const open = columns().filter((column) => column.style.display !== 'none');
    const rects = open.map((column) => {
      const r = column.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
    const leaf = open[2].querySelector('.dsh-pet-menu-item');
    leaf.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return {
      expandCalls,
      restoreCalls,
      actionCalls,
      expanded,
      rects,
      menuRemoved: !document.body.contains(menu.el),
    };
  });
  await page.close();

  assert.equal(result.expandCalls, 1);
  assert.equal(result.restoreCalls, 1);
  assert.equal(result.actionCalls, 1);
  assert.equal(result.expanded, false);
  assert.equal(result.menuRemoved, true);
  assert.equal(result.rects.length, 3);
  for (let i = 0; i < result.rects.length; i++) {
    for (let j = i + 1; j < result.rects.length; j++) {
      const a = result.rects[i];
      const b = result.rects[j];
      const overlaps = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      assert.equal(overlaps, false, `menu columns ${i} and ${j} must not overlap`);
    }
  }
  assert.equal(result.rects[2].left, result.rects[1].right + 4);
});
