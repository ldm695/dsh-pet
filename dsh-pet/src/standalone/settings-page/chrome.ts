/**
 * 设置页 HTML 外壳：左侧固定分区导航 + 右侧内容区，配置页把桌宠与 AI 两块合并在一处。
 *
 * 页面只在本机回环上由 ./server 提供；CSP 是 `style-src 'self'`，所以这里不许出现内联样式，
 * 也不许内联脚本。桌宠配置面板的内容依赖 GET /config，初始只有一句占位文案。
 * 图标走设置页自己的公开资源路径（/standalone-ai/icon.png），由应用路由按发行版提供，
 * 不复制第二份图；不能用插件路由 /logo——浏览器取 favicon 不带 Origin 也不带令牌，会被判成文件来源而 403。
 * 导航项以 `data-tab` 声明，脚本按约定找 `panel-<tab>`，新增分区只需照此加一对按钮与面板。
 * @module dsh-pet/src/standalone/settings-page/chrome
 */

/** 设置页 HTML。 */
export const settingsPage = `<!doctype html>
<html lang="zh-CN" data-dsh-theme="system" data-dsh-theme-ready="false" data-dsh-ai-ready-checked="false"><head><meta charset="utf-8"><base href="/"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>桌宠工作台</title><link rel="icon" type="image/png" href="/standalone-ai/icon.png"><link rel="stylesheet" href="/standalone-ai/settings.css">
<script src="/standalone-ai/settings.js" defer></script><script src="/standalone-ai/chat-panel.js" defer></script></head><body>
<main class="shell">
<aside class="side">
<nav class="nav" aria-label="设置分区"><div class="navList" role="tablist">
<button type="button" class="navCell" role="tab" id="tab-chat" data-tab="chat" data-title="对话" aria-controls="panel-chat" aria-selected="true"><svg class="navGlyph" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3.4h10a1.1 1.1 0 0 1 1.1 1.1v5.6A1.1 1.1 0 0 1 13 11.2H8.2L5 13.6v-2.4H3a1.1 1.1 0 0 1-1.1-1.1V4.5A1.1 1.1 0 0 1 3 3.4Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg><span class="navLabel">对话</span></button>
<button type="button" class="navCell" role="tab" id="tab-config" data-tab="config" data-title="配置" aria-controls="panel-config" aria-selected="false"><svg class="navGlyph" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M2.6 4.6h10.8M2.6 11.4h10.8"/><circle cx="6.2" cy="4.6" r="1.6" fill="currentColor" stroke="none"/><circle cx="9.8" cy="11.4" r="1.6" fill="currentColor" stroke="none"/></g></svg><span class="navLabel">配置</span></button>
</div></nav>
<div class="sideFoot">独立模式</div>
</aside>
<div class="main">
<div class="topbar"><h1 class="pageTitle" id="page-title">对话</h1><div class="topbarActions"><span class="dirty" id="dirty" hidden>有未保存的改动</span><span class="status topbarStatus" id="save-status" role="status" aria-live="polite"></span><button class="btn primary" id="save-all" type="button" hidden disabled>保存</button></div></div>
<div class="options">
<section class="panel" id="panel-config" role="tabpanel" aria-labelledby="tab-config" hidden>
<div class="settingsLayout">
<nav class="settingsNav" aria-label="配置分类">
<button type="button" class="settingsNavCell" id="setting-tab-pets" data-setting-target="setting-panel-pets" aria-current="location">宠物</button>
<button type="button" class="settingsNavCell" id="setting-tab-ai" data-setting-target="setting-panel-ai">模型连接</button>
<button type="button" class="settingsNavCell" id="setting-tab-general" data-setting-target="setting-panel-general">全局开关</button>
<button type="button" class="settingsNavCell" id="setting-tab-grouping" data-setting-target="setting-panel-grouping">聚集模式</button>
<button type="button" class="settingsNavCell" id="setting-tab-displayPriority" data-setting-target="setting-panel-displayPriority">桌宠显示层级</button>
<button type="button" class="settingsNavCell" id="setting-tab-voice" data-setting-target="setting-panel-voice">语音</button>
<button type="button" class="settingsNavCell" id="setting-tab-whisper" data-setting-target="setting-panel-whisper">碎碎念</button>
<button type="button" class="settingsNavCell" id="setting-tab-font" data-setting-target="setting-panel-font">外观与字体</button>
<button type="button" class="settingsNavCell" id="setting-tab-physics" data-setting-target="setting-panel-physics">拖拽与抛掷手感</button>
<button type="button" class="settingsNavCell" id="setting-tab-motion" data-setting-target="setting-panel-motion">动作频率</button>
<button type="button" class="settingsNavCell" id="setting-tab-context" data-setting-target="setting-panel-context">对话上下文</button>
<button type="button" class="settingsNavCell" id="setting-tab-environment" data-setting-target="setting-panel-environment">环境与定位</button>
<button type="button" class="settingsNavCell" id="setting-tab-desktopPerformance" data-setting-target="setting-panel-desktopPerformance">桌面性能与兼容</button>
<button type="button" class="settingsNavCell" id="setting-tab-advanced" data-setting-target="setting-panel-advanced">高级</button>
</nav>
<div class="settingsScroll">
<section class="settingsCategory" id="setting-panel-pets" aria-labelledby="setting-tab-pets">
<div id="pet-cards"><p class="empty">正在读取本机配置…</p></div>
</section>
<section class="settingsCategory" id="setting-panel-ai" aria-labelledby="setting-tab-ai">
<form id="settings" aria-describedby="privacy">
<div class="card"><div class="cardHead"><h2 class="cardTitle">模型连接</h2></div>
<p class="cardHint">独立模式自己连服务商，不经过 DSH；所有配置只保存在当前机器。</p>
<div class="field"><span class="fieldLabel" id="protocol-label">接口协议</span><div id="protocol-host"></div></div>
<div class="field"><label for="baseUrl">接口地址（Base URL）</label><input id="baseUrl" name="baseUrl" type="url" placeholder="https://example.com/v1" maxlength="2048" spellcheck="false" aria-describedby="endpoint-note"><p class="fieldHint" id="endpoint-note">服务商提供的基础接口地址，支持 HTTP 与 HTTPS，通常以 /v1 结尾。不要把密钥放进地址。</p></div>
<div class="field"><label for="model">模型名称</label><div class="combo" id="model-combo"><input id="model" name="model" type="text" maxlength="200" placeholder="填写或拉取服务商的模型 ID，例如 deepseek-chat" spellcheck="false" aria-describedby="model-note"><button id="model-toggle" class="comboToggle" type="button" aria-label="拉取并选择模型" aria-haspopup="listbox" aria-expanded="false"></button></div><p class="fieldHint" id="model-note">可以直接手填；点右侧箭头向端点拉取可用列表后选择。拉取只用本次填写的地址与密钥，不会保存。</p><p class="status" id="model-result" role="status" aria-live="polite"></p></div>
<div class="field"><label for="apiKey">API 密钥 <span class="hintInline" id="key-state">尚未读取</span></label><input id="apiKey" name="apiKey" type="password" autocomplete="new-password" maxlength="8192" placeholder="留空保留已保存的密钥" aria-describedby="key-note"><div class="keyActions" id="key-actions" hidden><button id="key-delete" class="btn ghost" type="button">删除已保存的密钥</button></div><p id="key-note" class="fieldHint">桌面应用使用系统安全存储加密且不回显；安全存储不可用时不会回退明文。</p></div>
<div class="field"><label for="deepseekApiKey">DeepSeek 语音密钥 <span class="hintInline" id="deepseek-key-state">尚未读取</span></label><input id="deepseekApiKey" name="deepseekApiKey" type="password" autocomplete="new-password" maxlength="4096" placeholder="留空保留已保存的密钥" aria-describedby="deepseek-key-note"><div class="keyActions" id="deepseek-key-actions" hidden><button id="deepseek-key-delete" class="btn ghost" type="button">删除已保存的语音密钥</button></div><p id="deepseek-key-note" class="fieldHint">只给 DeepSeek 语音合成与识别用，和上面的对话密钥分开存——对话走别家服务商时也能单独用 DeepSeek 语音。留空则依次沿用「余额选 DeepSeek 时的那把密钥」。</p></div>
<div class="field"><span class="fieldLabel" id="balance-provider-label">余额查询服务商</span><div id="balance-provider-host"></div><p class="fieldHint" id="balance-provider-note">可选：选定后可用上面保存的密钥查询余额，不选则不查询。余额接口只有 DeepSeek 官方、opencode Go 与 commandcode 提供，且密钥必须属于所选服务商。</p></div>
<div class="aiActions"><div class="aiActionButtons"><button id="balance-btn" class="btn" type="button" disabled>查询余额</button><button id="test-btn" class="btn" type="button">测试连接</button></div><div class="aiActionResults"><div class="aiActionResult" hidden><span class="aiActionResultLabel">余额查询</span><span id="balance-result" class="status" role="status" aria-live="polite"></span></div><div class="aiActionResult" hidden><span class="aiActionResultLabel">连接测试</span><span id="test-result" class="status" role="status" aria-live="polite"></span></div></div></div>
</div>
<p id="privacy" class="fineprint">所有配置与密钥仅保存在当前机器。</p>
</form>
</section>
<section class="settingsCategory" id="setting-panel-general" aria-labelledby="setting-tab-general"><div id="global-general"></div></section>
<section class="settingsCategory" id="setting-panel-grouping" aria-labelledby="setting-tab-grouping"><div id="global-grouping"></div></section>
<section class="settingsCategory" id="setting-panel-displayPriority" aria-labelledby="setting-tab-displayPriority"><div id="global-displayPriority"></div></section>
<section class="settingsCategory" id="setting-panel-voice" aria-labelledby="setting-tab-voice"><div id="global-voice"></div></section>
<section class="settingsCategory" id="setting-panel-whisper" aria-labelledby="setting-tab-whisper"><div id="global-whisper"></div></section>
<section class="settingsCategory" id="setting-panel-font" aria-labelledby="setting-tab-font"><div id="global-font"></div></section>
<section class="settingsCategory" id="setting-panel-physics" aria-labelledby="setting-tab-physics"><div id="global-physics"></div></section>
<section class="settingsCategory" id="setting-panel-motion" aria-labelledby="setting-tab-motion"><div id="global-motion"></div></section>
<section class="settingsCategory" id="setting-panel-context" aria-labelledby="setting-tab-context"><div id="global-context"></div></section>
<section class="settingsCategory" id="setting-panel-environment" aria-labelledby="setting-tab-environment"><div id="global-environment"></div></section>
<section class="settingsCategory" id="setting-panel-desktopPerformance" aria-labelledby="setting-tab-desktopPerformance"><div id="global-desktopPerformance"></div></section>
<section class="settingsCategory" id="setting-panel-advanced" aria-labelledby="setting-tab-advanced"><div id="global-advanced"></div></section>
</div>
</div>
</section>
<section class="panel" id="panel-chat" role="tabpanel" aria-labelledby="tab-chat">
<p id="chat-ai-unavailable" class="fieldHint aiReadinessHint" role="status" hidden>独立 AI 服务未就绪，对话功能不可用。请先在「AI 服务商」中完成配置并验证连接。</p>
<div class="pet-chat-host" id="pet-chat-root"></div>
</section>
</div>
</div>
</main>
<noscript>需要启用 JavaScript 才能保存设置。请从桌宠右键菜单打开本页。</noscript>
</body></html>`;
