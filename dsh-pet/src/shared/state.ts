/**
 * 轮询状态（/state）的客户端侧纯逻辑：拉取、叶子拍平、与基线比对。
 * 不负责写状态——动作端点只回执，数据只有一个出口；路径只按已知前后缀解析成落点
 * （见 resolveLeafPath），绝不按点号切分，因为宠物 id 允许含点号。
 * 两端共用同一份；首拉只记基线不渲染，否则刷新页面会把旧气泡重放一遍。
 * @module dsh-pet/src/shared/state
 */
import { ROUTE_PATH } from './constants.ts';
import { PET_LEAF_NAMES, SECTION_LEAF_NAMES, type PetLeafName, type SectionLeafName } from './state-types.ts';
import type { StateLeaf } from './state-types.ts';

export type {
  PetFacing,
  PetFacingY,
  PetLeafName,
  PositionMode,
  SectionLeafName,
  StateLeaf,
  StateSurface,
} from './state-types.ts';
export * from './state-leaves.ts';

/** 轮询状态的客户端视图（叶子已规范化：counter 必为数字）。 */
export interface PollState {
  /** 整份 S 的版本号（= 最后一次写入的编号），回传成 ?since= 表达「我手里这份是哪个版本」。
   *  老宿主不带此字段 → undefined：消费端据此退回定时轮询——老宿主不认识 since/timeout，
   *  会立刻返回，不退避就变成狂打。 */
  counter?: number;
  sections: Record<string, StateLeaf>;
  pets: Record<string, Record<string, StateLeaf>>;
}

/** 一次变化的叶子（path 供日志与调试，leaf 供渲染）。 */
export interface StateChange {
  path: string;
  leaf: StateLeaf;
}

/** 叶子规范化：形状不对（非对象或 counter 非数字）→ null，不让脏数据进渲染层。 */
function normLeaf(value: unknown): StateLeaf | null {
  if (!value || typeof value !== 'object') return null;
  const leaf = value as { counter?: unknown; data?: unknown };
  if (typeof leaf.counter !== 'number' || !Number.isFinite(leaf.counter)) return null;
  return { counter: leaf.counter, data: leaf.data ?? null };
}

/** 拉一次 /state；失败、HTTP 非 2xx 或形状不对都返回 null（轮询侧静默重试）。
 *  wait 传了就带 ?since=&timeout= 走长轮询：宿主在版本没变时挂起，直到任意叶子被写过或超时；
 *  不传则立刻返回全量。 */
export async function fetchState(
  baseUrl = ROUTE_PATH + '/state',
  wait?: { since: number; timeoutMs: number },
): Promise<PollState | null> {
  try {
    const url = wait ? `${baseUrl}?since=${wait.since}&timeout=${wait.timeoutMs}` : baseUrl;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const raw = (await res.json().catch(() => null)) as {
      ok?: unknown;
      counter?: unknown;
      sections?: unknown;
      pets?: unknown;
    } | null;
    // 业务失败也是 200：`ok:false` 的体不是快照，按失败处理（否则会被当成「空状态」成功一次）
    if (!raw || typeof raw !== 'object' || raw.ok === false) return null;
    const sections: Record<string, StateLeaf> = {};
    const rawSections =
      raw.sections && typeof raw.sections === 'object' ? (raw.sections as Record<string, unknown>) : {};
    for (const [name, value] of Object.entries(rawSections)) {
      const leaf = normLeaf(value);
      if (leaf) sections[name] = leaf;
    }
    const pets: Record<string, Record<string, StateLeaf>> = {};
    const rawPets = raw.pets && typeof raw.pets === 'object' ? (raw.pets as Record<string, unknown>) : {};
    for (const [petId, entry] of Object.entries(rawPets)) {
      if (!entry || typeof entry !== 'object') continue;
      const leaves: Record<string, StateLeaf> = {};
      for (const [name, value] of Object.entries(entry as Record<string, unknown>)) {
        const leaf = normLeaf(value);
        if (leaf) leaves[name] = leaf;
      }
      pets[petId] = leaves;
    }
    return {
      counter: typeof raw.counter === 'number' && Number.isFinite(raw.counter) ? raw.counter : undefined,
      sections,
      pets,
    };
  } catch {
    return null;
  }
}

/** 遍历 S 的所有叶子（sections 在前、pets 在后）。 */
function* walkLeaves(s: PollState): Generator<[string, StateLeaf]> {
  for (const [name, leaf] of Object.entries(s.sections ?? {})) yield ['sections.' + name, leaf];
  for (const [petId, leaves] of Object.entries(s.pets ?? {})) {
    for (const [name, leaf] of Object.entries(leaves ?? {})) yield ['pets.' + petId + '.' + name, leaf];
  }
}

/** S → { 叶子路径: counter }，首拉基线用；新增的 section 或宠物自动纳入。 */
export function flattenCounters(s: PollState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [path, leaf] of walkLeaves(s)) out[path] = leaf.counter;
  return out;
}

/** 与基线比对并就地推进基线，返回本次变化的叶子。
 *  首拉不要调它（用 flattenCounters 记基线），否则页面刷新会把旧数据重放一遍。 */
export function takeChanged(s: PollState, baseline: Record<string, number>): StateChange[] {
  const out: StateChange[] = [];
  for (const [path, leaf] of walkLeaves(s)) {
    if (baseline[path] === leaf.counter) continue;
    baseline[path] = leaf.counter;
    out.push({ path, leaf });
  }
  return out;
}

/** 一次叶子分发的落点：分段叶子，或某只宠物的叶子。 */
export type LeafTarget =
  { where: 'section'; name: SectionLeafName } | { where: 'pet'; name: PetLeafName; petId: string };

/** 把字符串收窄成分段叶子名。 */
function isSectionLeafName(name: string): name is SectionLeafName {
  return (SECTION_LEAF_NAMES as readonly string[]).includes(name);
}

/** 把字符串收窄成宠物叶子名。 */
function isPetLeafName(name: string): name is PetLeafName {
  return (PET_LEAF_NAMES as readonly string[]).includes(name);
}

/**
 * 把叶子路径解析成落点；不认识的（含空宠物 id、空叶子名）→ null，消费端跳过这一拍。
 *
 * 宠物 id 允许含点号，所以只按**最后一个**点切叶子名，绝不 `split('.')`：`pets.a.b.say` 的宠物是
 * `a.b`。规则在这里而不是在分发处，是为了能脱离 React 断言——两端共用同一份口径。
 */
export function resolveLeafPath(path: string): LeafTarget | null {
  if (path.startsWith('sections.')) {
    const name = path.slice('sections.'.length);
    return isSectionLeafName(name) ? { where: 'section', name } : null;
  }
  if (!path.startsWith('pets.')) return null;
  const rest = path.slice('pets.'.length);
  const dot = rest.lastIndexOf('.');
  // dot ≤ 0：没有叶子名（`pets.a`）或宠物 id 为空（`pets..say`）——都不是合法落点。
  if (dot <= 0) return null;
  const name = rest.slice(dot + 1);
  return isPetLeafName(name) ? { where: 'pet', name, petId: rest.slice(0, dot) } : null;
}

/** 动作端点：POST 一次，返回是否成功。
 *  动作不返回数据——数据只有 /state 一个出口。调用方收到 ok 后不需要再做别的：动作写叶子会让
 *  顶层 counter 变化，挂着的长轮询那一拍立刻返回。 */
export async function postAction(baseUrl: string, body?: unknown): Promise<boolean> {
  try {
    const res = await fetch(baseUrl, {
      method: 'POST',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!res.ok) return false;
    const data = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return data?.ok === true;
  } catch {
    return false;
  }
}
