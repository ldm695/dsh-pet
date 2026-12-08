/**
 * 保存请求的纯校验、白名单归一化与用户字段透传。
 *
 * 仅处理数据，不读取或写入文件；持久化操作由 ./save 承担。
 * @module dsh-pet/src/host/config/save-payload
 */
import { fontValid, modelSelectionValid, physicsValid, topFieldValid } from './validate.ts';
import { savePets } from './save-pets.ts';
/**
 * 保存用户层（PUT /config）：接受 pets + 全局开关 + physics / font / uiTheme / 显示层级 / 两个模型 / 对话参数。
 * 非白名单顶层字段（whisperPrompt、memes 等）从 existing 原样透传保留；eventsRefreshSec 可由设置页部分更新，
 * 并与 existing 合并以保留未编辑的事件周期。用户手动编辑的精调配置不会被设置页保存抹掉；白名单字段也只在请求体真的传了时才算白名单。
 * 非法 → 返回 null，由路由回 200 + 失败实体。与读取分离：文件宠物永不回写。
 */
export function saveUserConfig(
  raw: unknown,
  existing?: Record<string, unknown>,
): { pets: unknown[]; [key: string]: unknown } | null {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = savePets(o.pets);
  if (out === null) return null;
  const ne = o.notificationsEnabled;
  if (ne !== undefined && typeof ne !== 'boolean') return null;
  // 前台聚焦时也提醒（全局布尔，与 notificationsEnabled 同语义）：传了必须是布尔，没传走透传保留
  const nwf = o.notifyWhenFocused;
  if (nwf !== undefined && typeof nwf !== 'boolean') return null;
  // 点击音效开关（全局布尔，与 notificationsEnabled 同语义）：传了必须是布尔，没传走透传保留
  const cse = o.clickSoundEnabled;
  if (cse !== undefined && typeof cse !== 'boolean') return null;
  const wie = o.whisperImageEnabled;
  if (wie !== undefined && typeof wie !== 'boolean') return null;
  const wvo = o.whisperValleyOnly;
  if (wvo !== undefined && !topFieldValid('whisperValleyOnly', wvo)) return null;
  // 设置页只编辑 whisper 间隔；其余事件周期从 existing 合并保留。
  const ers = o.eventsRefreshSec;
  if (ers !== undefined && !topFieldValid('eventsRefreshSec', ers)) return null;
  const cie = o.chatImageEnabled;
  if (cie !== undefined && typeof cie !== 'boolean') return null;
  // 对话动作联动开关（全局布尔）：与上面几个开关同一套语义——传了必须是布尔，没传走透传保留
  const cae = o.chatAnimationEnabled;
  if (cae !== undefined && typeof cae !== 'boolean') return null;
  const cts = o.confineToScreen;
  if (cts !== undefined && typeof cts !== 'boolean') return null;
  const ge = o.groupingEnabled;
  if (ge !== undefined && typeof ge !== 'boolean') return null;
  const gci = o.groupingCenterIntervalSec;
  if (gci !== undefined && !topFieldValid('groupingCenterIntervalSec', gci)) return null;
  const gfce = o.groupingFixedCenterEnabled;
  if (gfce !== undefined && typeof gfce !== 'boolean') return null;
  const gfc = o.groupingFixedCenter;
  if (gfc !== undefined && !topFieldValid('groupingFixedCenter', gfc)) return null;
  // 语音播报开关与音色（全局）：与上面几个布尔同语义；音色只验 `provider/音色` 形态，
  // 校验直接复用读取侧的 topFieldValid，读写同一份规则。
  const ve = o.voiceEnabled;
  if (ve !== undefined && typeof ve !== 'boolean') return null;
  const vn = o.voiceName;
  if (vn !== undefined && !topFieldValid('voiceName', vn)) return null;
  // 识别实现（全局）：只验形态，存在性由 hear 解析时判——配置校验拿不到运行时注册表
  const sp = o.speechProvider;
  if (sp !== undefined && !topFieldValid('speechProvider', sp)) return null;
  // 天气城市覆盖（全局，只读 main）：空串是有效值（= 跟随 IP 自动定位），
  // 因此这里与其它可选字段不同——判的是 undefined 而不是真值，清空输入框必须能写回空串。
  const ec = o.environmentCity;
  if (ec !== undefined && !topFieldValid('environmentCity', ec)) return null;
  // 播放音量（全局系数，0–1）：与上面同一套语义——传了必须合法，没传走透传保留。
  const vv = o.voiceVolume;
  if (vv !== undefined && !topFieldValid('voiceVolume', vv)) return null;
  // 语音播报的两个细分开关（周期碎碎念 / 待办提醒）：与上面两个布尔同语义——传了必须是布尔，
  // 没传走透传保留；校验直接复用读取侧的 topFieldValid，读写同一份规则。
  const vwe = o.voiceWhisperEnabled;
  if (vwe !== undefined && !topFieldValid('voiceWhisperEnabled', vwe)) return null;
  const vte = o.voiceTodoEnabled;
  if (vte !== undefined && !topFieldValid('voiceTodoEnabled', vte)) return null;
  const vne = o.voiceNotifyEnabled;
  if (vne !== undefined && !topFieldValid('voiceNotifyEnabled', vne)) return null;
  // 系统托盘开关（全局，仅桌面模式）：与上面几个全局布尔同语义——传了必须是布尔，没传走透传保留。
  const te = o.trayEnabled;
  if (te !== undefined && typeof te !== 'boolean') return null;
  // physics（拖拽抛掷手感，设置页「物理」区可图形化编辑）：整段校验——physicsValid 与读取侧
  // 是同一份规则（gravity/groundFriction ≥ 0、restitution ∈ [0,1]、throwPower > 0、两个布尔）。
  // 传了就按白名单写入；没传则走下面的透传保留（用户手改的值原样不动）。
  const ph = o.physics;
  if (ph !== undefined && !physicsValid(ph)) return null;
  // animationWeights（动作频率；设置页「动作频率」卡写的就是它）：与 physics 同一套语义——
  // 传了就整段校验后进白名单，没传则走下面的透传保留。校验复用读取侧的 topFieldValid
  // （三个权重都是非负有限数），落盘只留 idle / turn / move 三个数字。
  const aw = o.animationWeights;
  if (aw !== undefined && !topFieldValid('animationWeights', aw)) return null;
  // font（字体种类 / 字号 / 是否随宠物缩放；设置页「外观与字体」区写的就是它）：与 physics
  // 同一套语义——传了就整段校验后进白名单，没传则走下面的透传保留。
  // 校验直接复用读取侧的 fontValid（family 白名单 / size 4~200 / followPet 布尔），读写同一份规则。
  const fo = o.font;
  if (fo !== undefined && !fontValid(fo)) return null;
  const ut = o.uiTheme;
  if (ut !== undefined && !topFieldValid('uiTheme', ut)) return null;
  const dp = o.petDisplayPriority;
  if (dp !== undefined && !topFieldValid('petDisplayPriority', dp)) return null;
  const dwm = o.desktopWindowMode;
  if (dwm !== undefined && !topFieldValid('desktopWindowMode', dwm)) return null;
  const dha = o.desktopHardwareAcceleration;
  if (dha !== undefined && !topFieldValid('desktopHardwareAcceleration', dha)) return null;
  // whisperModel / chatModel（碎碎念 / 对话各自的服务商 + 模型；设置页两个下拉框写的就是它们）：
  // 与 physics 同一套语义——传了就整段校验后进白名单，没传则走下面的透传保留。
  // 落盘时归一化成 { provider, model } 两个 trim 过的字符串（请求体多带的键不写进用户层）。
  const wm = o.whisperModel;
  if (wm !== undefined && !modelSelectionValid(wm)) return null;
  const cm = o.chatModel;
  if (cm !== undefined && !modelSelectionValid(cm)) return null;
  // chatMemoryRounds（对话历史条数；设置页「AI 模型与对话上下文」区的数字输入框写的就是它）：
  // 与 physics / 模型同语义——传了就校验后进白名单，没传则走下面的透传保留。
  // 校验直接复用读取侧的 topFieldValid（有限且 ≥ 0），读写同一份规则，不另写一套。
  const cmr = o.chatMemoryRounds;
  if (cmr !== undefined && !topFieldValid('chatMemoryRounds', cmr)) return null;
  // chatImageLimit（对话配图张数上限；设置页「AI 模型与对话上下文」区的数字输入框写的就是它）：
  // 与 chatMemoryRounds 同一套语义——传了就校验后进白名单，没传则走下面的透传保留。
  const cil = o.chatImageLimit;
  if (cil !== undefined && !topFieldValid('chatImageLimit', cil)) return null;
  const cleanModel = (v: Record<string, unknown>): { provider: string; model: string } => ({
    provider: String(v.provider).trim(),
    model: String(v.model).trim(),
  });
  const cleanWeights = (v: Record<string, unknown>): { idle: number; turn: number; move: number } => ({
    idle: Number(v.idle),
    turn: Number(v.turn),
    move: Number(v.move),
  });
  const cleanFont = (v: Record<string, unknown>): Record<string, unknown> => ({
    family: String(v.family),
    size: Number(v.size),
    followPet: v.followPet === true,
    applyToSettingsPage: v.applyToSettingsPage === true,
    applyToContextMenu: v.applyToContextMenu !== false,
  });
  // 白名单可编辑字段：pets 来自请求体，其余（四个全局开关 / physics / 两个模型 /
  // 对话历史条数）同样只在请求体真的传了时才写（未传则走下面的透传保留，不凭空造值）
  const outConfig: { pets: unknown[]; [key: string]: unknown } = { pets: out };
  if (ne !== undefined) outConfig.notificationsEnabled = ne;
  if (nwf !== undefined) outConfig.notifyWhenFocused = nwf;
  if (cse !== undefined) outConfig.clickSoundEnabled = cse;
  if (wie !== undefined) outConfig.whisperImageEnabled = wie;
  if (wvo !== undefined) outConfig.whisperValleyOnly = wvo;
  if (ers !== undefined) {
    const old = existing?.eventsRefreshSec;
    const preserved = old && typeof old === 'object' && !Array.isArray(old) ? old : {};
    outConfig.eventsRefreshSec = Object.assign({}, preserved, ers as Record<string, unknown>);
  }
  if (cie !== undefined) outConfig.chatImageEnabled = cie;
  if (cae !== undefined) outConfig.chatAnimationEnabled = cae;
  if (cts !== undefined) outConfig.confineToScreen = cts;
  if (ge !== undefined) outConfig.groupingEnabled = ge;
  if (gci !== undefined) outConfig.groupingCenterIntervalSec = Number(gci);
  if (gfce !== undefined) outConfig.groupingFixedCenterEnabled = gfce;
  if (gfc !== undefined) {
    const point = gfc as Record<string, unknown>;
    outConfig.groupingFixedCenter = { x: Number(point.x), y: Number(point.y) };
  }
  if (ve !== undefined) outConfig.voiceEnabled = ve;
  if (vn !== undefined) outConfig.voiceName = vn;
  if (vv !== undefined) outConfig.voiceVolume = vv;
  if (vwe !== undefined) outConfig.voiceWhisperEnabled = vwe;
  if (vte !== undefined) outConfig.voiceTodoEnabled = vte;
  if (vne !== undefined) outConfig.voiceNotifyEnabled = vne;
  if (sp !== undefined) outConfig.speechProvider = sp;
  if (ec !== undefined) outConfig.environmentCity = String(ec).trim();
  if (te !== undefined) outConfig.trayEnabled = te;
  if (ph !== undefined) outConfig.physics = ph;
  if (aw !== undefined) outConfig.animationWeights = cleanWeights(aw as Record<string, unknown>);
  if (fo !== undefined) outConfig.font = cleanFont(fo as Record<string, unknown>);
  if (ut !== undefined) outConfig.uiTheme = ut;
  if (dp !== undefined) outConfig.petDisplayPriority = dp;
  if (dwm !== undefined) outConfig.desktopWindowMode = dwm;
  if (dha !== undefined) outConfig.desktopHardwareAcceleration = dha;
  if (wm !== undefined) outConfig.whisperModel = cleanModel(wm as Record<string, unknown>);
  if (cm !== undefined) outConfig.chatModel = cleanModel(cm as Record<string, unknown>);
  // 数值归一化落盘：请求体传 "9" 也存成 9（与读取侧 topFieldValid 的 Number() 口径一致）
  if (cmr !== undefined) outConfig.chatMemoryRounds = Number(cmr);
  if (cil !== undefined) outConfig.chatImageLimit = Number(cil);
  // 透传保留：请求体未携带的顶层字段，从 existing（磁盘现有用户文件）原样带回——
  // 设置页只提交 pets(+全局开关+physics+模型+对话历史条数)，手改的 whisperPrompt/memes/... 借此保住。
  // 白名单字段只在「请求体传了」时才算白名单（已由上方写入）；未传时走这里透传磁盘旧值——
  // 否则整包调用的调用方漏传一个字段，就会把用户既有设置悄悄抹成默认。
  const bodyOwned = new Set(['pets']);
  if (ne !== undefined) bodyOwned.add('notificationsEnabled');
  if (nwf !== undefined) bodyOwned.add('notifyWhenFocused');
  if (cse !== undefined) bodyOwned.add('clickSoundEnabled');
  if (wie !== undefined) bodyOwned.add('whisperImageEnabled');
  if (wvo !== undefined) bodyOwned.add('whisperValleyOnly');
  if (ers !== undefined) bodyOwned.add('eventsRefreshSec');
  if (cie !== undefined) bodyOwned.add('chatImageEnabled');
  if (cae !== undefined) bodyOwned.add('chatAnimationEnabled');
  if (cts !== undefined) bodyOwned.add('confineToScreen');
  if (ge !== undefined) bodyOwned.add('groupingEnabled');
  if (gci !== undefined) bodyOwned.add('groupingCenterIntervalSec');
  if (gfce !== undefined) bodyOwned.add('groupingFixedCenterEnabled');
  if (gfc !== undefined) bodyOwned.add('groupingFixedCenter');
  if (ve !== undefined) bodyOwned.add('voiceEnabled');
  if (vn !== undefined) bodyOwned.add('voiceName');
  if (vv !== undefined) bodyOwned.add('voiceVolume');
  if (vwe !== undefined) bodyOwned.add('voiceWhisperEnabled');
  if (vte !== undefined) bodyOwned.add('voiceTodoEnabled');
  if (vne !== undefined) bodyOwned.add('voiceNotifyEnabled');
  if (sp !== undefined) bodyOwned.add('speechProvider');
  if (ec !== undefined) bodyOwned.add('environmentCity');
  if (te !== undefined) bodyOwned.add('trayEnabled');
  if (ph !== undefined) bodyOwned.add('physics');
  if (aw !== undefined) bodyOwned.add('animationWeights');
  if (fo !== undefined) bodyOwned.add('font');
  if (ut !== undefined) bodyOwned.add('uiTheme');
  if (dp !== undefined) bodyOwned.add('petDisplayPriority');
  if (dwm !== undefined) bodyOwned.add('desktopWindowMode');
  if (dha !== undefined) bodyOwned.add('desktopHardwareAcceleration');
  bodyOwned.add('workbenchTarget');
  if (wm !== undefined) bodyOwned.add('whisperModel');
  if (cm !== undefined) bodyOwned.add('chatModel');
  if (cmr !== undefined) bodyOwned.add('chatMemoryRounds');
  if (cil !== undefined) bodyOwned.add('chatImageLimit');
  if (existing && typeof existing === 'object') {
    for (const key of Object.keys(existing)) {
      if (bodyOwned.has(key)) continue; // 白名单字段由请求体决定
      // 只透传可精调的顶层字段，其余（如 memes/unknown/占位）一并保留，不丢弃用户内容
      outConfig[key] = existing[key];
    }
  }
  return outConfig;
}
