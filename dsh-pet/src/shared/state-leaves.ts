/**
 * 共享状态协议各类载荷的类型与解码函数。
 * @module dsh-pet/src/shared/state-leaves
 */
import { toBalanceState, type BalanceState } from './balance/index.ts';
import { toWorkStatus, type WorkStatusSnapshot } from './work-status.ts';
import type { PetFacing, PositionMode, StateLeaf, StateSurface } from './state-types.ts';

/** 收窄状态载荷里的可选消费端标记。 */
function targetSurfaceOf(data: Record<string, unknown>): StateSurface | undefined {
  return data.targetSurface === 'web' || data.targetSurface === 'desktop' ? data.targetSurface : undefined;
}

/** 类型收窄：余额叶子 → `{ state, manual, petId? }`。
 *  manual = 这次写入是手动触发的（/balance 命令、桌面「查看余额」菜单），由宿主在写入时标记，
 *  消费端据此决定余额不可用时要不要必弹文字说明。
 *  petId = 这次刷新「给谁看」（右键菜单点的那只）；缺省 = 不带归属，所有开了余额的宠物都照常显示。
 *  形状非法 → null，消费端跳过这一拍。 */
export function readBalance(leaf: StateLeaf): { state: BalanceState; manual: boolean; petId?: string } | null {
  const state = toBalanceState(leaf.data);
  if (!state) return null;
  const manual = (leaf.data as { manual?: unknown }).manual === true;
  const rawPetId = (leaf.data as { petId?: unknown }).petId;
  const petId = typeof rawPetId === 'string' && rawPetId !== '' ? rawPetId : undefined;
  return petId === undefined ? { state, manual } : { state, manual, petId };
}

/** 说话指令（`pets.<id>.say` 的两种形态）。
 *  say：弹一个气泡，duration = 显示时长（毫秒；缺省 10s，0 = 字面意思「不显示」），
 *  anim 只在显式 false 时出现，表示这次不联动 events.whisper 动画、只弹气泡。
 *  clear：收起当前气泡（POST /bubble/clear 的落点），必须是单独形态——空文本会被判成非法、整拍跳过。
 *  配图两种形态并列、由字段名区分：image = 表情包池内的名称（消费端拼图片路径），url = 第三方给的完整地址。
 *  不做「一个中性字段装两种值」：消费端必须知道该不该拼路径，靠 startsWith('http') 嗅探在名字像 URL 时会出错。
 *  voiceTo：宿主指定这一句该由哪一端念（目前只有周期碎碎念与待办提醒写入）；缺省 = 谁都不念。
 */
export type SayCue =
  | {
      kind: 'say';
      text: string;
      image?: string;
      url?: string;
      duration?: number;
      anim?: boolean;
      voiceTo?: VoiceTarget;
      targetSurface?: StateSurface;
    }
  | { kind: 'clear'; targetSurface?: StateSurface };

/** 一次说话该由哪一端念。 */
export type VoiceTarget = StateSurface;

/** 类型收窄：宠物说话叶子 → SayCue（形状非法或空文本 → null，消费端跳过这一拍）。
 *  碎碎念、命令气泡、对话回复共用这一个叶子——前端本来就是同一条展示链路。
 *  duration 与 anim 缺省即默认行为（10s + 联动），不写这两个字段的叶子照常能读。 */
export function readSay(leaf: StateLeaf): SayCue | null {
  if (!leaf.data || typeof leaf.data !== 'object') return null;
  const d = leaf.data as {
    text?: unknown;
    image?: unknown;
    url?: unknown;
    duration?: unknown;
    anim?: unknown;
    voiceTo?: unknown;
    targetSurface?: unknown;
    clear?: unknown;
  };
  // 清空指令优先：它不带 text，所以必须排在文本校验前面
  const targetSurface = targetSurfaceOf(d as Record<string, unknown>);
  if (d.clear === true) return { kind: 'clear', ...(targetSurface ? { targetSurface } : {}) };
  if (typeof d.text !== 'string' || !d.text) return null;
  return {
    kind: 'say',
    text: d.text,
    image: typeof d.image === 'string' ? d.image : undefined,
    // 第三方给的配图地址（完整 URL，scheme 已由宿主卡在 http/https）。与 image 并列、互斥，
    // 消费端有 url 就用 url，否则拼表情包路径——判别位在字段名上，见 SayCue 的说明。
    url: typeof d.url === 'string' ? d.url : undefined,
    // 只认 ≥0 的有限数：非法值当没给（写端已校验，这里只是防御，不让脏数据毁掉整拍）
    duration: typeof d.duration === 'number' && Number.isFinite(d.duration) && d.duration >= 0 ? d.duration : undefined,
    anim: typeof d.anim === 'boolean' ? d.anim : undefined,
    // 只认两个合法字面量：写错的一端名等于「不指定」，消费端据此不念
    voiceTo: d.voiceTo === 'web' || d.voiceTo === 'desktop' ? d.voiceTo : undefined,
    ...(targetSurface ? { targetSurface } : {}),
  };
}

/** 类型收窄：工作状态叶子 → 快照（形状非法 → null，消费端跳过这一拍）。
 *  与余额不同没有「手动」标记：工作状态永远由 DSH 事件驱动，没有用户主动要的那条路。 */
export function readWorkStatus(leaf: StateLeaf): WorkStatusSnapshot | null {
  return toWorkStatus(leaf.data);
}

/** `sections.env` 的天气段：字段与宿主的 WeatherSnapshot 同形，只留渲染用得到的。 */
export interface EnvWeather {
  /** 天气站点名（地名搜索返回的中文名，可能与 IP 给的城市差一个字）。 */
  readonly city: string;
  /** 天气短语（如“阴”）。 */
  readonly summary: string;
  /** 气温（°C）。 */
  readonly temperatureC: number;
  /** 体感温度（°C）。 */
  readonly apparentC: number;
  /** 相对湿度（%）。 */
  readonly humidityPercent: number;
  /** 风速（km/h）。 */
  readonly windKph: number;
  /** WMO 天气码，渲染层可据此配图标。 */
  readonly code: number;
  /** 观测时刻（站点当地时间，ISO 字符串）。 */
  readonly observedAt: string;
}

/** `/environment` 写进 `sections.env` 的内容。 */
export interface EnvState {
  /** 省 / 州；IP 库没给时缺省。 */
  readonly region?: string;
  /** 市；整条定位失败时可能只有省或都没有。 */
  readonly city?: string;
  /** 当前天气；查不到时缺省。 */
  readonly weather?: EnvWeather;
  /** 只有这只宠物点亮环境气泡。 */
  readonly petId: string;
  /** 写入时刻（ms）。 */
  readonly ts: number;
}

/** 类型收窄：环境叶子 → EnvState（形状非法 → null，消费端跳过这一拍）。 */
export function readEnv(leaf: StateLeaf): EnvState | null {
  if (!leaf.data || typeof leaf.data !== 'object') return null;
  const d = leaf.data as { region?: unknown; city?: unknown; weather?: unknown; petId?: unknown; ts?: unknown };
  if (typeof d.petId !== 'string' || d.petId === '') return null;
  if (typeof d.ts !== 'number' || !Number.isFinite(d.ts)) return null;
  const weather = d.weather === undefined ? undefined : envWeatherOf(d.weather);
  // 写了 weather 但形状不对：整拍跳过，别让半个天气渲染成「0°C」
  if (d.weather !== undefined && weather === undefined) return null;
  return {
    ...(typeof d.region === 'string' && d.region !== '' ? { region: d.region } : {}),
    ...(typeof d.city === 'string' && d.city !== '' ? { city: d.city } : {}),
    ...(weather === undefined ? {} : { weather }),
    petId: d.petId,
    ts: d.ts,
  };
}

/** 天气段收窄：任一必备字段缺失或非法 → undefined。 */
function envWeatherOf(value: unknown): EnvWeather | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const w = value as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const city = typeof w.city === 'string' ? w.city : undefined;
  const summary = typeof w.summary === 'string' ? w.summary : undefined;
  const observedAt = typeof w.observedAt === 'string' ? w.observedAt : undefined;
  const temperatureC = num(w.temperatureC);
  const apparentC = num(w.apparentC);
  const humidityPercent = num(w.humidityPercent);
  const windKph = num(w.windKph);
  const code = num(w.code);
  if (
    city === undefined ||
    summary === undefined ||
    observedAt === undefined ||
    temperatureC === undefined ||
    apparentC === undefined ||
    humidityPercent === undefined ||
    windKph === undefined ||
    code === undefined
  ) {
    return undefined;
  }
  return { city, summary, temperatureC, apparentC, humidityPercent, windKph, code, observedAt };
}

/** 类型收窄：点播动画叶子 → 动画名或地址 + 播放回执（两者都空 → null，消费端跳过这一拍）。
 *  name：该宠物动画池内的名字，名字即文件名，消费端换源并走菜单动作处理（镜像修正、移动类走真实位移）；
 *  url：第三方给的完整地址，直接换源播一次、不走菜单语义——裸地址没有「是不是文字类/移动类」这些属性。
 *  「这个动画是否存在于该宠物」由宿主在写入前保证，播放端不兜底。
 *  playbackId 是宿主受理时生成的回执编号，渲染端在播放的四个时机上报真实状态；
 *  老宿主不写这个字段 → undefined，按「无回执」处理。
 *  facing 是调用方显式指定的朝向：undefined = 没指定，不动朝向，保持当前朝向——不是回落 left。 */
export function readAnim(
  leaf: StateLeaf,
): { name?: string; url?: string; playbackId?: string; facing?: PetFacing; targetSurface?: StateSurface } | null {
  if (!leaf.data || typeof leaf.data !== 'object') return null;
  const d = leaf.data as {
    name?: unknown;
    url?: unknown;
    playbackId?: unknown;
    facing?: unknown;
    targetSurface?: unknown;
  };
  const name = typeof d.name === 'string' && d.name ? d.name : undefined;
  const url = typeof d.url === 'string' && d.url ? d.url : undefined;
  const targetSurface = targetSurfaceOf(d as Record<string, unknown>);
  // 两个都缺席 = 形状非法（宿主写端保证恰好一个，这里不替它猜）
  if (name === undefined && url === undefined) return null;
  return {
    name,
    url,
    playbackId: typeof d.playbackId === 'string' && d.playbackId ? d.playbackId : undefined,
    // 朝向：只认两个字面量，其余（含缺省、老宿主、脏值）一律 undefined = 不动朝向
    facing: d.facing === 'left' || d.facing === 'right' ? d.facing : undefined,
    ...(targetSurface ? { targetSurface } : {}),
  };
}

/** 占用锁叶子的形态：`{ locked: true, expiresAt }` = 正被第三方占用，`{ locked: false }` = 没有占用。 */
export type LockState =
  { locked: true; expiresAt: number; targetSurface?: StateSurface } | { locked: false; targetSurface?: StateSurface };

/** 类型收窄：占用锁叶子 → LockState（形状非法 → null，消费端跳过这一拍）。
 *
 *  这是状态不是指令：宿主写、渲染端读来决定要不要冻结自己——随机链不掷骰、暂停自播动画、
 *  忽略自动来源的余额与工作状态表现。宿主停不掉一段正在播的视频，「完全静止」最终由渲染端执行。
 *
 *  宿主不会到点推一次「锁没了」：expiresAt 是唯一真相，渲染端据此自己定时解除（宿主侧过期是懒判的）。
 *  读到已经过去的 expiresAt 就等于没有锁——刷新页面后拿到陈旧叶子时必须按这个判，不能只看 locked。
 *  不含 lockId：那是持锁者的凭证，不能放进人人可读的 /state。
 */
export function readLock(leaf: StateLeaf): LockState | null {
  if (!leaf.data || typeof leaf.data !== 'object') return null;
  const d = leaf.data as { locked?: unknown; expiresAt?: unknown; targetSurface?: unknown };
  const targetSurface = targetSurfaceOf(d as Record<string, unknown>);
  if (d.locked === false) return { locked: false, ...(targetSurface ? { targetSurface } : {}) };
  if (d.locked !== true) return null;
  // locked:true 却缺 expiresAt（或非法）= 形状非法：宁可不冻结，也不猜一个到期时刻
  if (typeof d.expiresAt !== 'number' || !Number.isFinite(d.expiresAt)) return null;
  return { locked: true, expiresAt: d.expiresAt, ...(targetSurface ? { targetSurface } : {}) };
}

/** 睡觉叶子的形态：`{ sleeping: true, start, loop, end }` = 正在睡（三段名由宿主挑定），
 *  `{ sleeping: false }` = 醒着。 */
export type SleepState =
  | { sleeping: true; start: string; loop: string; end: string; restored?: true; targetSurface?: StateSurface }
  | { sleeping: false; targetSurface?: StateSurface };

/** 类型收窄：睡觉叶子 → SleepState（形状非法 → null，消费端跳过这一拍）。
 *
 *  这是状态不是指令：渲染端读它决定要不要睡，不往回写。三段名字由宿主挑定并一起写进叶子，
 *  渲染端照此播「开始（一次）→ 循环（无限）→ 起来（一次）」——自己重新挑会让两端播到不同的一套。
 *  `sleeping: true` 却缺任何一段名 = 形状非法：宁可不睡（保持现状），也不要播一段不存在的动画。
 */
export function readSleep(leaf: StateLeaf): SleepState | null {
  if (!leaf.data || typeof leaf.data !== 'object') return null;
  const d = leaf.data as {
    sleeping?: unknown;
    start?: unknown;
    loop?: unknown;
    end?: unknown;
    restored?: unknown;
    targetSurface?: unknown;
  };
  const targetSurface = targetSurfaceOf(d as Record<string, unknown>);
  if (d.sleeping === false) return { sleeping: false, ...(targetSurface ? { targetSurface } : {}) };
  if (d.sleeping !== true) return null;
  for (const name of [d.start, d.loop, d.end]) {
    if (typeof name !== 'string' || name === '') return null;
  }
  return {
    sleeping: true,
    start: d.start as string,
    loop: d.loop as string,
    end: d.end as string,
    ...(d.restored === true ? { restored: true as const } : {}),
    ...(targetSurface ? { targetSurface } : {}),
  };
}

/** 类型收窄：位置指令叶子 → `{ x, y, mode, duration }`（形状非法 → null，消费端跳过这一拍）。
 *  这是指令不是状态上报：宿主写、前端读来挪宠物，前端不往回写。
 *  x/y 是宠物中心的归一化坐标（0~1，宿主写入前已夹取）；duration 只有 line 模式才有，其余恒为 0。 */
export function readPosition(
  leaf: StateLeaf,
): { x: number; y: number; mode: PositionMode; duration: number; targetSurface?: StateSurface } | null {
  if (!leaf.data || typeof leaf.data !== 'object') return null;
  const d = leaf.data as { x?: unknown; y?: unknown; mode?: unknown; duration?: unknown; targetSurface?: unknown };
  const targetSurface = targetSurfaceOf(d as Record<string, unknown>);
  if (typeof d.x !== 'number' || !Number.isFinite(d.x)) return null;
  if (typeof d.y !== 'number' || !Number.isFinite(d.y)) return null;
  if (d.mode !== 'instant' && d.mode !== 'spring' && d.mode !== 'line') return null;
  if (d.mode === 'line') {
    // line 缺 duration（或非法）就是形状非法：宿主一定会写，写错宁可跳过这一拍，也不替它猜一个时间
    if (typeof d.duration !== 'number' || !Number.isFinite(d.duration) || d.duration < 0) return null;
    return { x: d.x, y: d.y, mode: 'line', duration: d.duration, ...(targetSurface ? { targetSurface } : {}) };
  }
  return { x: d.x, y: d.y, mode: d.mode, duration: 0, ...(targetSurface ? { targetSurface } : {}) };
}

/** 类型收窄：抛掷指令叶子 → `{ angle, power }`（形状非法 → null，消费端跳过这一拍）。
 *  angle 单位为度（0 = 正右，逆时针为正）；power 是力度倍率（1.0 = 1200 px/s 软钳速前）。
 *  同样是指令，前端不往回写。 */
export function readThrow(leaf: StateLeaf): { angle: number; power: number } | null {
  if (!leaf.data || typeof leaf.data !== 'object') return null;
  const d = leaf.data as { angle?: unknown; power?: unknown };
  if (typeof d.angle !== 'number' || !Number.isFinite(d.angle)) return null;
  if (typeof d.power !== 'number' || !Number.isFinite(d.power) || d.power <= 0) return null;
  return { angle: d.angle, power: d.power };
}
