/**
 * 桌宠气泡共享样式与戳破动画时长。
 * @module dsh-pet/src/client/bubble-style
 */
import { ROUTE_PATH } from '../shared/constants.ts';

/** 说话气泡被戳破后的消失时长（ms），CSS keyframes 与 JS 收起定时器共用。 */
export const WHISPER_POP_MS = 420;

/** 气泡内联样式：白色半透明圆泡加底部小尾巴，盒子尺寸锚字号 `--f`，位置锚宠物尺寸。
 *  width:max-content 不可省：left:50% 的绝对定位盒可用宽度只有包含块一半，shrink-to-fit
 *  会先被卡死；先按内容取宽，再由 max-width 收口。box-sizing 钉死 content-box，避免宿主
 *  全局 border-box 把内边距算进宽度；断词用 break-word，数字与单位不会被拆行。
 */
export const BUBBLE_CSS = [
  // 本地字体：由 host 从 assets/fonts 提供；font-display:swap 先回退后切换。
  `@font-face{font-family:"ShangshouSoftCandy";src:url("${ROUTE_PATH}/font/上首软糖体.ttf") format("truetype");font-display:swap;font-weight:400}`,
  '.dsh-pet-bubble{position:absolute;left:50%;transform:translateX(-50%);' +
    'bottom:calc(100% - var(--dsh-pet-size)*0.108);' +
    'width:max-content;min-width:calc(var(--f)*5.7143);max-width:min(calc(var(--f)*16),100%);' +
    // 钉死 content-box：宿主可能全局设了 border-box，让 min/max-width 把内边距算进去，
    // 表现为「明明还有空位却折行」；桌面端同样钉死，两端一致。
    'box-sizing:content-box;' +
    'padding:calc(var(--f)*0.4835) calc(var(--f)*0.6593);' +
    'border-radius:calc(var(--f)*0.7692);' +
    'background:var(--dsh-ui-surface,rgba(255,255,255,.92));' +
    '--f0:var(--dsh-pet-font-bubble,calc(var(--dsh-pet-size)*0.0455));--f:var(--f0);' +
    'color:var(--dsh-ui-text,#2b2b2b);font-family:var(--dsh-pet-font-family,"ShangshouSoftCandy","Yuanti SC","YouYuan","幼圆","Comic Sans MS","PingFang SC","Microsoft YaHei",sans-serif);' +
    'font-size:var(--f);line-height:1.6;z-index:3;pointer-events:none;' +
    'box-shadow:0 calc(var(--f)*0.1978) calc(var(--f)*0.7692) rgba(0,0,0,.14),0 1px 3px rgba(0,0,0,.08);' +
    'backdrop-filter:blur(6px);opacity:0;transition:opacity .25s ease;' +
    'white-space:normal;overflow-wrap:break-word}',
  // 底部尾巴：小三角指向下方宠物，尺寸锚字号。
  '.dsh-pet-bubble::after{content:"";position:absolute;left:50%;bottom:calc(var(--f)*-0.3736);' +
    'transform:translateX(-50%);border:calc(var(--f)*0.3736) solid transparent;' +
    'border-top-color:var(--dsh-ui-surface,rgba(255,255,255,.92));border-bottom:none}',
  '.dsh-pet-bubble.is-on{opacity:1}',
  // 碎碎念变体：字号缩到余额气泡的 0.75，宽度下限更窄，上限与折行规则相同。
  '.dsh-pet-bubble.dsh-pet-whisper{font-size:calc(var(--f)*0.7473);' +
    'min-width:calc(var(--f)*2.1978);max-width:min(calc(var(--f)*10.989),100%)}',
  // 配图样式在 shared 的 MEME_BUBBLE_CSS，这里只保留标题与行样式。
  '.dsh-pet-bubble .pet-bub-title{font-size:calc(var(--f)*0.7692);color:var(--dsh-ui-muted,rgba(43,43,43,.6));margin-bottom:calc(var(--f)*0.1978)}',
  '.dsh-pet-bubble .pet-bub-row{display:flex;justify-content:space-between;gap:calc(var(--f)*0.6593);flex-wrap:wrap}',
  // 档位行由多个片段拼成：只在片段之间换行，片段内部不拆字，避免竖排。
  '.dsh-pet-bubble .pet-bub-row>span{white-space:nowrap}',
  '.dsh-pet-bubble .pet-bub-sub{font-size:calc(var(--f)*0.7692);color:var(--dsh-ui-muted,rgba(43,43,43,.6))}',
  '.dsh-pet-bubble .pet-bub-val{font-variant-numeric:tabular-nums;font-weight:650;color:var(--dsh-ui-text,#1f1f1f)}',
  '.dsh-pet-bubble .pet-bub-err{color:#d94f3d;font-size:calc(var(--f)*0.7692)}',
  '.dsh-pet-bubble .pet-bub-tag{margin-left:calc(var(--f)*0.2857);font-size:calc(var(--f)*0.4835);color:rgba(43,43,43,.55);border:1px solid rgba(43,43,43,.25);' +
    'border-radius:calc(var(--f)*0.2857);padding:0 calc(var(--f)*0.1978);vertical-align:1px}',
  // 峰/谷计价档位：峰红、谷绿。
  '.dsh-pet-bubble .pet-bub-tier{font-weight:700}',
  '.dsh-pet-bubble .pet-bub-tier-peak{color:#e53935}',
  '.dsh-pet-bubble .pet-bub-tier-idle{color:#2e9e4f}',
  // 展开态：每个窗口一行，进度条长度等于已用百分比。
  // 气泡默认不挡宿主页面，只有可点的气泡（余额翻页、工作状态跳会话、说话气泡戳破）才开命中。
  '.dsh-pet-bubble.is-clickable{pointer-events:auto;cursor:pointer}',
  // 戳破：鼓一下 → 缩成小泡泡 → 模糊散掉。transform 必须带上 translateX(-50%)，否则动画一覆盖
  // 就把居中定位丢了，气泡会横向跳半个身位；时长与 WHISPER_POP_MS 保持一致。
  '.dsh-pet-bubble.is-popping{pointer-events:none;animation:dsh-pet-bubble-pop-out ' +
    WHISPER_POP_MS +
    'ms cubic-bezier(.2,.72,.3,1) forwards}',
  '@keyframes dsh-pet-bubble-pop-out{0%{transform:translateX(-50%) scale(1);opacity:1;filter:blur(0)}' +
    '16%{transform:translateX(-50%) scale(1.07);opacity:1;filter:blur(0)}' +
    '34%{transform:translateX(-50%) scale(1.16);opacity:.92;filter:blur(.3px)}' +
    '62%{transform:translateX(-50%) scale(.9);opacity:.42;filter:blur(2px)}' +
    '100%{transform:translateX(-50%) scale(.55);opacity:0;filter:blur(7px)}}',
  // 收起态排不下「窗口名 + 条 + 百分比 + 重置」四列，展开态单独加宽并缩到 60% 字号。
  '.dsh-pet-bubble.is-expanded{--f:calc(var(--f0)*0.6);width:min(calc(var(--f)*21),100%);max-width:100%}',
  // 淡出：换内容前先透明，换完去掉这个类再淡入。
  '.dsh-pet-bubble.is-on.is-fading{opacity:0}',
  '.dsh-pet-bubble .pet-bub-quota{display:flex;align-items:center;gap:calc(var(--f)*0.4);margin:calc(var(--f)*0.13) 0}',
  '.dsh-pet-bubble .pet-bub-quota-label{flex:none;min-width:calc(var(--f)*1.9);font-size:calc(var(--f)*0.7692);color:rgba(43,43,43,.6)}',
  '.dsh-pet-bubble .pet-bub-quota-bar{flex:1 1 auto;height:calc(var(--f)*0.5);border-radius:calc(var(--f)*0.25);background:rgba(43,43,43,.12);overflow:hidden}',
  '.dsh-pet-bubble .pet-bub-quota-fill{display:block;height:100%;border-radius:inherit;background:#2e9e4f}',
  '.dsh-pet-bubble .pet-bub-quota-fill.pet-bub-quota-warn{background:#e8952f}',
  '.dsh-pet-bubble .pet-bub-quota-fill.pet-bub-quota-crit{background:#e53935}',
  '.dsh-pet-bubble .pet-bub-quota-used{flex:none;min-width:calc(var(--f)*2.2);text-align:right;font-variant-numeric:tabular-nums;font-weight:650;color:#1f1f1f}',
  '.dsh-pet-bubble .pet-bub-quota-reset{flex:none;min-width:calc(var(--f)*2.6);text-align:right;font-size:calc(var(--f)*0.7692);color:rgba(43,43,43,.6)}',
  // 用量页（第三页）：三行两列占满展开态宽度，总量是唯一的大字。
  // 配色只给进/出两处强调，其余沿用次级灰——同页里超过两种彩色会盖过数值本身。
  '.dsh-pet-bubble .pet-bub-usage{display:flex;flex-direction:column;gap:calc(var(--f)*0.22);margin:calc(var(--f)*0.1) 0}',
  '.dsh-pet-bubble .pet-bub-usage-line{display:flex;align-items:baseline;justify-content:space-between;gap:calc(var(--f)*0.8);line-height:1.45}',
  '.dsh-pet-bubble .pet-bub-usage-title{font-size:calc(var(--f)*0.7692);color:rgba(43,43,43,.62)}',
  '.dsh-pet-bubble .pet-bub-usage-total{font-size:calc(var(--f)*1.45);line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.02em;color:#1f1f1f}',
  '.dsh-pet-bubble .pet-bub-usage-in{font-size:calc(var(--f)*0.7692);font-variant-numeric:tabular-nums;color:#3f6ea8}',
  '.dsh-pet-bubble .pet-bub-usage-out{font-size:calc(var(--f)*0.7692);font-variant-numeric:tabular-nums;color:#b4703c}',
  '.dsh-pet-bubble .pet-bub-usage-period{font-size:calc(var(--f)*0.7692);color:rgba(43,43,43,.62)}',
  '.dsh-pet-bubble .pet-bub-usage-spend{font-size:calc(var(--f)*0.7692);font-weight:650;font-variant-numeric:tabular-nums;color:#1f1f1f}',
  // 进出比例条：两段按真实占比分宽，颜色与下面的数字一一对应；占比极小时只留一条细线，不放大。
  '.dsh-pet-bubble .pet-bub-usage-bar{display:flex;height:calc(var(--f)*0.3);border-radius:calc(var(--f)*0.15);overflow:hidden;background:rgba(43,43,43,.1);margin:calc(var(--f)*0.05) 0}',
  '.dsh-pet-bubble .pet-bub-usage-bar-in{display:block;height:100%;background:#3f6ea8}',
  '.dsh-pet-bubble .pet-bub-usage-bar-out{display:block;height:100%;background:#b4703c}',
  // 环境气泡：主区（图标 + 大字气温 + 中文短语）、三行键值、脚注。键值行复用余额的
  // .pet-bub-row / .pet-bub-sub / .pet-bub-val，只补主区与脚注两种新排版。
  '.dsh-pet-bubble .pet-env-main{display:flex;align-items:center;gap:calc(var(--f)*0.4)}',
  '.dsh-pet-bubble .pet-env-icon{color:#5f7f9e;display:block}',
  '.dsh-pet-bubble .pet-env-icon svg{width:calc(var(--f)*1.55);height:calc(var(--f)*1.55);display:block}',
  '.dsh-pet-bubble .pet-env-temp{font-size:calc(var(--f)*1.75);line-height:1.1;font-weight:700;letter-spacing:-.02em;' +
    'font-variant-numeric:tabular-nums;color:var(--dsh-ui-text,#1f1f1f)}',
  '.dsh-pet-bubble .pet-env-summary{font-size:calc(var(--f)*0.95);color:var(--dsh-ui-muted,rgba(43,43,43,.68));' +
    'align-self:flex-end;padding-bottom:calc(var(--f)*0.22)}',
  '.dsh-pet-bubble .pet-env-foot{margin-top:calc(var(--f)*0.3);padding-top:calc(var(--f)*0.18);' +
    'border-top:1px solid var(--dsh-ui-border,rgba(43,43,43,.1));font-size:calc(var(--f)*0.6);' +
    'color:var(--dsh-ui-muted,rgba(43,43,43,.45))',
].join('\n');
