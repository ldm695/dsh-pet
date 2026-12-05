/**
 * 设置页样式：照 DSH 设置对话框的令牌与排版写成一份普通 CSS。
 *
 * 令牌值取自 dsh-client-ui-theme 与 dsh-client-ui-settings-general 的浅色主题，
 * 名字保持 `--dsw-*` 原样，改版时能对着上游逐项核对。
 * 不内联样式、不引 CDN：页面 CSP 是 default-src 'none'。
 * @module dsh-pet/src/standalone/settings-page/style
 */
import { PANEL_CSS } from '../../client/chat/panel-css.ts';
import { ROUTE_SEGMENT } from '../../shared/constants.ts';

const CANDY_FONT_URL = `${ROUTE_SEGMENT}/font/${encodeURIComponent('上首软糖体')}.ttf`;

/** 设置页样式表。 */
export const settingsStyle = `@font-face{font-family:"ShangshouSoftCandy";src:url("${CANDY_FONT_URL}") format("truetype");font-display:swap;font-weight:400}
:root{
  color-scheme:light dark;
  --dsw-static-neutral-bluish-00:#fff;--dsw-static-neutral-bluish-50:#f9fafb;--dsw-static-neutral-bluish-75:#f1f3f5;
  --dsw-static-neutral-bluish-100:#ebeef2;--dsw-static-neutral-bluish-200:#e1e5ee;--dsw-static-neutral-bluish-300:#cfd3d6;
  --dsw-static-neutral-bluish-600:#81858c;--dsw-static-neutral-bluish-700:#61666b;--dsw-static-neutral-bluish-1000:#0f1115;
  --dsw-static-blue-500:#3b82f6;--dsw-static-red-500:#ef4444;--dsw-static-green-600:#15803d;
  --dsw-alias-bg-base:var(--dsw-static-neutral-bluish-50);--dsw-alias-bg-layer-2:var(--dsw-static-neutral-bluish-00);
  --dsw-alias-label-primary:var(--dsw-static-neutral-bluish-1000);--dsw-alias-label-secondary:var(--dsw-static-neutral-bluish-700);
  --dsw-alias-label-tertiary:var(--dsw-static-neutral-bluish-600);
  --dsw-alias-border-l1:#0000000a;--dsw-alias-border-l2:#0000001a;--dsw-alias-border-l3:#0000001f;--dsw-alias-border-l4:#00000029;
  --dsw-alias-interactive-bg-hover:#2631480f;--dsw-alias-interactive-bg-active:#2631481a;
  --dsw-alias-settings-card-fill:var(--dsw-alias-bg-layer-2);--dsw-alias-settings-card-stroke:var(--dsw-alias-border-l2);
  --dsw-specific-sidebar-nav-item-active:var(--dsw-static-neutral-bluish-100);
  --dsw-elevation-prominent:0 0 0 .5px var(--dsw-alias-border-l4),0 3px 8px 0 #0000000a,0 0 20px 0 #0000000d;
  --dsh-card-shadow:0 1px 2px #0000000a,0 4px 12px #00000005;
  --dsh-status-ok:var(--dsw-static-green-600);--dsh-status-error:var(--dsw-static-red-500);
  --dsw-alias-bg-mask-1:#0000003d;
  --dsw-radius-xs:4px;--dsw-radius-sm:8px;--dsw-radius-md:12px;--dsw-radius-lg:16px;--dsw-radius-panel:28px;
  --dsw-font-family:var(--dsh-pet-font-family,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei UI",sans-serif);
  --dsh-scrollbar-thumb:var(--dsw-alias-border-l4);--dsh-scrollbar-thumb-hover:var(--dsw-alias-border-l3);
  --dsh-sidebar-width:208px;--dsh-content-width:880px;
  --dsw-static-neutral-00:#fff;--dsw-alias-bg-layer-1:var(--dsw-static-neutral-bluish-00);
  --dsw-font-s-14:14px/1.55 var(--dsw-font-family);--dsw-font-xxs-12:12px/1.55 var(--dsw-font-family);
  --dsw-font-xxxs-11:11px/1.45 var(--dsw-font-family);
  --dsw-radius-xl:20px;
  --dsw-specific-bubble:#e8f0fe;--dsw-specific-input-major:var(--dsw-alias-bg-layer-2);
  --dsw-alias-bg-module-platform:var(--dsw-static-neutral-bluish-75);--dsw-alias-bg-multi-select:#3b82f61a;
  --dsw-alias-button-info-fill:var(--dsw-static-blue-500);--dsw-alias-button-info-hover:#2f6fe0;
  --dsw-alias-interactive-bg-hover-danger:#ef44441a;
  --dsw-alias-label-caption:var(--dsw-static-neutral-bluish-600);
  --dsw-alias-label-primary-foreground:var(--dsw-static-neutral-bluish-00);
  --dsw-alias-state-business-primary:var(--dsw-static-blue-500);
  --dsw-alias-state-error-primary:var(--dsw-static-red-500);--dsw-alias-state-error-secondary:var(--dsw-static-red-500);
  --dsw-alias-tooltip-bg:#1f2329;
  --ds-ease-in-out:cubic-bezier(.4,0,.2,1);--ds-transition-duration-fast:.12s;
}
:root[data-dsh-theme="dark"]{
  color-scheme:dark;
  --dsw-static-neutral-bluish-00:#202328;--dsw-static-neutral-bluish-50:#15171b;--dsw-static-neutral-bluish-75:#1c1f24;
  --dsw-static-neutral-bluish-100:#272b31;--dsw-static-neutral-bluish-200:#353a42;--dsw-static-neutral-bluish-300:#464d57;
  --dsw-static-neutral-bluish-600:#9ba3ad;--dsw-static-neutral-bluish-700:#c2c8d0;--dsw-static-neutral-bluish-1000:#f1f3f5;
  --dsw-static-neutral-00:#202328;--dsw-alias-border-l1:#ffffff0d;--dsw-alias-border-l2:#ffffff1a;--dsw-alias-border-l3:#ffffff24;--dsw-alias-border-l4:#ffffff30;
  --dsw-alias-interactive-bg-hover:#ffffff0d;--dsw-alias-interactive-bg-active:#ffffff18;--dsw-specific-sidebar-nav-item-active:#30353c;
  --dsw-elevation-prominent:0 0 0 .5px #ffffff20,0 4px 14px #00000050;--dsw-alias-bg-mask-1:#00000080;
  --dsh-card-shadow:0 1px 2px #00000038,0 4px 14px #00000024;
  --dsh-status-ok:#4ade80;--dsh-status-error:#f87171;
  --dsw-specific-bubble:#273445;--dsw-alias-tooltip-bg:#111317;--dsw-static-blue-500:#78aaff;--dsw-alias-button-info-hover:#5794f5;
  --dsw-alias-label-primary-foreground:#15171b;--dsw-alias-bg-multi-select:#78aaff24;--dsw-alias-interactive-bg-hover-danger:#ef444426;
}
@media(prefers-color-scheme:dark){:root[data-dsh-theme="system"]{
  color-scheme:dark;
  --dsw-static-neutral-bluish-00:#202328;--dsw-static-neutral-bluish-50:#15171b;--dsw-static-neutral-bluish-75:#1c1f24;
  --dsw-static-neutral-bluish-100:#272b31;--dsw-static-neutral-bluish-200:#353a42;--dsw-static-neutral-bluish-300:#464d57;
  --dsw-static-neutral-bluish-600:#9ba3ad;--dsw-static-neutral-bluish-700:#c2c8d0;--dsw-static-neutral-bluish-1000:#f1f3f5;
  --dsw-static-neutral-00:#202328;--dsw-alias-border-l1:#ffffff0d;--dsw-alias-border-l2:#ffffff1a;--dsw-alias-border-l3:#ffffff24;--dsw-alias-border-l4:#ffffff30;
  --dsw-alias-interactive-bg-hover:#ffffff0d;--dsw-alias-interactive-bg-active:#ffffff18;--dsw-specific-sidebar-nav-item-active:#30353c;
  --dsw-elevation-prominent:0 0 0 .5px #ffffff20,0 4px 14px #00000050;--dsw-alias-bg-mask-1:#00000080;
  --dsh-card-shadow:0 1px 2px #00000038,0 4px 14px #00000024;
  --dsh-status-ok:#4ade80;--dsh-status-error:#f87171;
  --dsw-specific-bubble:#273445;--dsw-alias-tooltip-bg:#111317;--dsw-static-blue-500:#78aaff;--dsw-alias-button-info-hover:#5794f5;
  --dsw-alias-label-primary-foreground:#15171b;--dsw-alias-bg-multi-select:#78aaff24;--dsw-alias-interactive-bg-hover-danger:#ef444426;
}}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{height:100%}
body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.55 var(--dsw-font-family);-webkit-font-smoothing:antialiased}
a{color:var(--dsw-static-blue-500)}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background:var(--dsh-scrollbar-thumb);border-radius:99px;border:3px solid transparent;background-clip:content-box}::-webkit-scrollbar-thumb:hover{background:var(--dsh-scrollbar-thumb-hover);background-clip:content-box}
.shell{display:grid;grid-template-columns:max-content minmax(0,1fr);width:100vw;height:100vh;overflow:hidden;background:var(--dsw-alias-bg-base)}
.side{display:flex;width:max-content;max-width:min(240px,24vw);flex-direction:column;min-width:0;min-height:0;padding:16px 10px 12px;background:var(--dsw-alias-bg-layer-2);border-right:1px solid var(--dsw-alias-border-l2)}
.nav{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0}
.navList{display:flex;width:100%;max-width:100%;flex-direction:column;gap:3px;min-height:0;padding:3px;overflow-y:auto}
.navCell{display:flex;width:100%;min-width:0;align-items:center;gap:9px;height:36px;padding:0 11px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}
.navCell:hover{background:var(--dsw-alias-interactive-bg-hover)}
.navCell[aria-selected=true]{background:var(--dsw-specific-sidebar-nav-item-active);color:var(--dsw-alias-label-primary);font-weight:500}
.navGlyph{flex:none;width:16px;height:16px;display:block}
.navLabel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sideFoot{width:100%;flex:none;margin-top:10px;padding:10px 11px 2px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.main{display:flex;flex-direction:column;min-width:0;min-height:0}
.topbar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:16px;height:56px;padding:0 24px;background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l2)}
.topbarActions{display:flex;align-items:center;justify-content:flex-end;gap:10px;min-width:0}
.topbarStatus:empty{display:none}
.topbarStatus:not(:empty){max-width:min(46vw,480px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pageTitle{margin:0;font-size:15px;font-weight:600;line-height:24px;letter-spacing:-.01em;color:var(--dsw-alias-label-primary)}
.dirty{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:999px;background:var(--dsw-alias-bg-multi-select);color:var(--dsw-static-blue-500);font-size:12px;font-weight:500;line-height:1;white-space:nowrap}
.options{display:flex;flex:1;flex-direction:column;min-width:0;min-height:0}
.panel{display:flex;flex:1;flex-direction:column;min-height:0;overflow:hidden}
.scroll{flex:1;min-height:0;overflow-y:auto;padding:20px 24px 28px}
.scroll>*{width:100%;max-width:var(--dsh-content-width);margin-left:auto;margin-right:auto}
.settingsLayout{--settings-nav-gutter:24px;display:flex;flex:1;min-width:0;min-height:0;gap:20px;padding:18px var(--settings-nav-gutter) 0}
.settingsNav{display:flex;flex:0 0 auto;width:max-content;min-width:124px;max-width:30%;max-height:100%;overflow-y:auto;overscroll-behavior:contain;flex-direction:column;gap:2px;align-self:flex-start;position:sticky;top:0;padding:2px var(--settings-nav-gutter) 20px 0;border-right:1px solid var(--dsw-alias-border-l1)}
.settingsNavCell{display:block;width:100%;max-width:100%;min-height:32px;padding:6px 11px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;text-align:left;white-space:nowrap;cursor:pointer}
.settingsNavCell:hover{background:var(--dsw-alias-interactive-bg-hover)}
.settingsNavCell[aria-current=location]{background:var(--dsw-specific-sidebar-nav-item-active);color:var(--dsw-alias-label-primary);font-weight:500}
.settingsScroll{position:relative;flex:1;min-width:0;min-height:0;overflow-y:auto;overscroll-behavior:contain;scroll-behavior:smooth;padding:2px 6px 16px 0}
.settingsScroll>*{width:100%;max-width:var(--dsh-content-width);margin-left:auto;margin-right:auto}
.settingsCategory{min-width:0;scroll-margin-top:8px;margin-bottom:0}
.entryNote{margin:0 0 14px;padding:0 2px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
/* 对话面板自己管内边距与滚动，这里只负责给它一个确定高度的容器；宽度与配置页对齐。 */
.pet-chat-host{display:flex;flex:1;flex-direction:column;min-height:0;overflow:hidden;width:100%;max-width:var(--dsh-content-width);margin-left:auto;margin-right:auto}
#chat-ai-unavailable{width:100%;max-width:var(--dsh-content-width);margin:12px auto;padding:8px 12px;box-sizing:border-box}
#panel-chat:has(#chat-ai-unavailable:not([hidden])) .pet-chat{padding-top:0}
.card{background:var(--dsw-alias-settings-card-fill);border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-lg);padding:20px 22px;margin-bottom:16px;box-shadow:var(--dsh-card-shadow)}
.card:first-child{margin-top:2px}
.cardHead{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 6px}
.cardTitle{margin:0;font-size:15px;font-weight:600;line-height:22px;letter-spacing:-.01em}
.cardHint{margin:0 0 14px;font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
.field{margin:14px 0 0}
.voiceVolumeField{margin-bottom:8px}
.field>label,.fieldLabel{display:block;margin:0 0 6px;font-size:13px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.fieldHint{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
.aiReadinessHint{color:var(--dsh-status-error);margin:0;padding:9px 12px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover-danger)}
.card .aiReadinessHint{margin:8px 0 14px}
.row{display:flex;gap:8px;align-items:center}
.row>input{flex:1;min-width:0}
.row>.btn,.petBar .btn{height:36px}
input[type=text],input[type=url],input[type=password],input[type=number],select,textarea{display:block;width:100%;min-height:36px;padding:7px 11px;border:1px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px}
.rangeControl{display:flex;align-items:center;gap:14px;min-height:36px}
.rangeControl input[type=range]{flex:1;min-width:0;margin:0;accent-color:var(--dsw-alias-button-info-fill);cursor:pointer}
.rangeValue{flex:none;min-width:3.5em;color:var(--dsw-alias-label-primary);font:500 13px/1.4 var(--dsw-font-family);font-variant-numeric:tabular-nums;text-align:right}
textarea{min-height:76px;resize:vertical;line-height:1.6}
input:hover:not(:disabled),select:hover:not(:disabled),textarea:hover:not(:disabled){border-color:var(--dsw-static-neutral-bluish-300)}
/* :where() 把元素选择器权重降到 0：对话面板用「外层容器 focus-within 变色」代替逐控件焦点环，
   保持 input:focus-visible 的 (0,1,1) 会压过面板里的 .pet-chat-input{outline:none}，把焦点环画进输入框。 */
:where(input,select,textarea,button):focus-visible,.navCell:focus-visible,.settingsNavCell:focus-visible{outline:2px solid var(--dsw-static-blue-500);outline-offset:1px}
input:disabled,select:disabled,textarea:disabled{background:var(--dsw-static-neutral-bluish-50);color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 16px;margin-top:14px}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:14px}
.grid2>.field,.grid3>.field{margin-top:0;min-width:0}
.rowCheck{display:flex;align-items:flex-start;gap:12px;padding:10px 8px;margin:0 -8px;border-top:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);cursor:pointer}
.rowCheck:hover:not(.is-disabled){background:var(--dsw-alias-interactive-bg-hover)}
.rowCheck:first-of-type{border-top:0}
.rowCheck input{width:16px;height:16px;margin:2px 0 0;accent-color:var(--dsw-static-blue-500);flex:none}
.rowCheckText{min-width:0}
.rowCheck.is-disabled{opacity:.55;cursor:not-allowed}
.rowCheckTitle{display:block;font-size:13.5px;font-weight:500;color:var(--dsw-alias-label-primary);line-height:1.45}
.rowCheckHint{display:block;margin-top:2px;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-tertiary)}
.horizontalOnlyScope{padding:10px 8px;margin:0 -8px;border-top:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm)}
.horizontalOnlyScope.is-disabled{opacity:.55}
.horizontalOnlyOptions{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:8px}
.horizontalOnlyOption{display:inline-flex;align-items:center;gap:8px;cursor:pointer;color:var(--dsw-alias-label-primary);font-size:13.5px}
.horizontalOnlyOption input{width:16px;height:16px;margin:0;accent-color:var(--dsw-static-blue-500);flex:none}
.horizontalOnlyOption.is-disabled{cursor:not-allowed}
.horizontalOnlyScope:not(.is-disabled) .horizontalOnlyOption.is-disabled{opacity:.55}
.btn{height:32px;padding:0 14px;border:1px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:500 13px/1 var(--dsw-font-family);cursor:pointer;white-space:nowrap}
.btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.btn.primary{padding:0 16px;background:var(--dsw-alias-button-info-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground)}
.btn.primary:hover:not(:disabled){background:var(--dsw-alias-button-info-hover);opacity:1}
.btn.primary:disabled{opacity:1;background:var(--dsw-static-neutral-bluish-200);border-color:var(--dsw-alias-border-l2);color:var(--dsw-static-neutral-bluish-700)}
.btn.ghost{border-color:transparent;color:var(--dsw-alias-label-secondary)}
.btn:disabled{opacity:.5;cursor:not-allowed}
.tabs{display:flex;gap:4px;flex-wrap:wrap;margin:0 0 12px}
.entryToolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 14px;margin:2px 0 14px;padding:10px 14px;background:var(--dsw-alias-settings-card-fill);border:1px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-md);box-shadow:var(--dsh-card-shadow)}
.entryToolbar>div:empty{display:none}
.entryToolbar .tabs{order:1;flex:1 1 200px;min-width:0;margin:0}
.entryToolbar>.fieldHint{order:2;flex:1 1 200px;min-width:180px;margin:0;line-height:1.5}
.entryToolbar>.entryToolbarActions{order:3;display:flex;align-items:center;gap:8px;flex:none;margin-left:auto}
.entryToolbar>.entryToolbarActions>.btn{height:30px}
.entryToolbar:has(.tabs){align-items:flex-start}
.entryToolbar:has(.tabs)>.entryToolbarActions{order:2;align-self:flex-start}
.entryToolbar:has(.tabs)>.fieldHint{order:3;flex:1 0 100%;min-width:0;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}
.tab{height:30px;padding:0 12px;border:1px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:500 13px/1 var(--dsw-font-family);cursor:pointer}
.tab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.tab[aria-selected=true]{background:var(--dsw-specific-sidebar-nav-item-active);border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);font-weight:600}
.status{margin:0;min-height:20px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary)}
.status[data-error=true]{color:var(--dsh-status-error)}
.status[data-ok=true]{color:var(--dsh-status-ok)}
.pathRow{display:flex;align-items:center;gap:12px;padding:8px 0;font-size:12px;color:var(--dsw-alias-label-secondary);border-top:1px solid var(--dsw-alias-border-l1)}
.pathRow:first-child{border-top:0}
.pathKey{flex:none;width:76px;font-weight:500;color:var(--dsw-alias-label-tertiary)}
.pathValue{flex:1;min-width:0;padding:2px 7px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-base);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,"SF Mono",Consolas,monospace;font-size:11.5px}
.hintInline{font-weight:400;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.testRow{display:flex;align-items:center;gap:10px;margin-top:14px;flex-wrap:wrap}
.aiActions{margin-top:16px;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l1)}
.aiActionButtons{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.aiActionResults{display:grid;gap:6px;margin-top:10px}
.aiActionResult{display:flex;align-items:flex-start;gap:8px;min-width:0}
.aiActionResult[hidden]{display:none}
.aiActionResultLabel{flex:none;font-size:12px;font-weight:500;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.aiActionResult .status{flex:1;min-width:0;min-height:0;overflow-wrap:anywhere}
.combo{position:relative;display:flex;align-items:center}
.combo input{padding-right:40px}
.comboToggle{position:absolute;right:4px;display:flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.comboToggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.comboToggle:disabled{opacity:.45;cursor:not-allowed}
.keyActions{display:flex;justify-content:flex-end;margin-top:8px}
.keyActions .btn{height:28px;padding:0 10px;font-size:12px}
.avatarRow{display:flex;align-items:center;gap:14px;margin:4px 0 14px;padding-bottom:14px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.avatarImg{flex:none;width:60px;height:60px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);object-fit:cover;background:var(--dsw-alias-bg-layer-1)}
.avatarBox{display:flex;flex-direction:column;gap:6px;min-width:0;align-items:flex-start}
.avatarBox .fieldHint{margin:0}
.avatarBox .status{margin:0;min-height:0}
.gridTight{margin-top:14px}
.fieldTight{margin:0}
.fineprint{margin:4px 4px 18px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.petBar{display:flex;align-items:center;gap:8px;margin:0 0 14px}
.select{position:relative}
.selectTrigger{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:36px;padding:7px 11px;border:1px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;text-align:left;cursor:pointer}
.selectTrigger:hover:not(:disabled){border-color:var(--dsw-static-neutral-bluish-300)}
.selectTrigger:disabled{background:var(--dsw-static-neutral-bluish-50);color:var(--dsw-alias-label-tertiary);cursor:not-allowed}
.selectValue{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.selectChevron{flex:none;width:16px;height:16px;color:var(--dsw-alias-label-tertiary);transition:transform .12s ease}
.selectTrigger[aria-expanded=true] .selectChevron{transform:rotate(180deg)}
.selectMenu{position:fixed;z-index:60;margin:0;padding:4px;list-style:none;overflow-y:auto;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);box-shadow:var(--dsw-elevation-prominent)}
.selectGroup{padding:6px 10px 2px;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.selectItem{padding:7px 10px;border-radius:var(--dsw-radius-sm);font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.selectItem:hover,.selectItem.active{background:var(--dsw-alias-interactive-bg-hover)}
.selectItem[aria-selected=true]{background:var(--dsw-specific-sidebar-nav-item-active);font-weight:500}
.dialogMask{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--dsw-alias-bg-mask-1)}
.dialog{width:min(420px,100%);padding:20px 22px 16px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent)}
.dialogTitle{margin:0 0 8px;font-size:15px;font-weight:600;line-height:22px}
.dialogText{margin:0;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-secondary);white-space:pre-line;word-break:break-word}
.dialogActions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
.unsavedDialogActions{flex-wrap:wrap}
.unsavedDialogActions .btn{font-family:var(--dsw-font-family)}
.personaWrap{position:relative}
.personaCount{position:absolute;right:10px;bottom:8px;padding:2px 6px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-2);font-size:11px;line-height:1.2;color:var(--dsw-alias-label-tertiary);pointer-events:none}
.btn.danger{background:var(--dsw-static-red-500);border-color:transparent;color:#fff}
.btn.danger:hover:not(:disabled){opacity:.9}
.btn.dangerOutline{border-color:color-mix(in srgb,var(--dsh-status-error) 38%,transparent);background:transparent;color:var(--dsh-status-error)}
.btn.dangerOutline:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger);border-color:color-mix(in srgb,var(--dsh-status-error) 58%,transparent)}
.petBar .select{flex:1;min-width:0}
.empty{padding:16px 0;font-size:13px;color:var(--dsw-alias-label-tertiary)}
@media(max-width:767px){
  .shell{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  .side{width:100%;max-width:none;padding:10px 8px 8px;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l2)}
  .nav{flex:none}
  .navList{width:100%;max-width:100%;flex-direction:row;gap:4px;padding:3px;overflow-x:auto;overflow-y:hidden}
  .navCell{width:auto;min-width:0;flex:0 0 auto;padding:0 12px}
  .navLabel{flex:none}
  .sideFoot{display:none}
  .topbar{height:48px;padding:0 16px}
  .scroll{padding:16px 16px 24px}
  .settingsLayout{flex-direction:column;gap:10px;padding:12px 14px 0}
  .settingsNav{position:static;flex:none;width:100%;min-width:0;max-width:100%;max-height:none;flex-direction:row;overflow-x:auto;overflow-y:hidden;padding:0 0 6px;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l1)}
  .settingsNavCell{width:auto;flex:0 0 auto;max-width:none}
  .settingsScroll{width:100%;padding:2px 2px 24px 0}
  .entryToolbar{padding:10px 12px}
  .card{padding:16px}
  .grid2,.grid3{grid-template-columns:1fr}
}
@media(prefers-reduced-motion:no-preference){.navCell,.settingsNavCell,.btn,.tab,.rowCheck,.selectTrigger,input,select,textarea{transition:background-color .12s ease,border-color .12s ease,color .12s ease}}
${PANEL_CSS}
`;
