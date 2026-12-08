/** 保存时校验并归一化用户配置中的宠物列表。 */
import { defaultLog } from '../log-file.ts';
import { CORNER_SET, isValidPetId } from './constants.ts';
import { isValidSizePercent } from '../../shared/pet-size.ts';
import { arePetPositionOffsetsValid, isPetSizeValid } from '../../shared/pet-config-validation.ts';
import { readPetVisibility } from '../../shared/pet-display.ts';

/** 校验并生成用户层可写入的宠物字段；列表缺失、为空或含无效项时返回 `null`。 */
export function savePets(value: unknown): unknown[] | null {
  const arr = Array.isArray(value) ? value : null;
  if (!arr || !arr.length) return null;
  const out: unknown[] = [];
  const seenIds = new Set<string>();
  for (const p of arr) {
    if (!p || typeof p !== 'object') return null;
    const pp = p as Record<string, unknown>;
    // 与 mergePet 的身份规则一致：先 trim，再判唯一性，最后写盘。
    const id = typeof pp.id === 'string' ? pp.id.trim() : '';
    // 有意过滤文件名非法字符（Windows 保留符 + 控制字符），防止配置值逃逸 main-config.jsonc 路径
    if (!isValidPetId(id) || seenIds.has(id)) return null;
    seenIds.add(id);
    const size = Number(pp.size);
    if (!isPetSizeValid(size)) return null;
    // 百分比大小（可选）：与读取侧同一份判定。传了就必须是不小于 1 的数字（不设上限），否则整包 400；
    // 缺省表示不用百分比——这里不回填默认值，否则清空会变成「显式写回一个百分比」。
    const sizePercent = pp.sizePercent;
    if (sizePercent !== undefined && sizePercent !== null && !isValidSizePercent(sizePercent)) return null;
    // 显示名：可重复不校验唯一；缺失/留空/非字符串 → 按该宠物 id 处理（兼容旧配置）并告警
    let name = typeof pp.name === 'string' ? pp.name.trim() : '';
    if (!name) {
      defaultLog('warn', `dsh-pet: pet「${id}」缺少 name，已按默认 ${id}（宠物 id）处理`);
      name = id;
    }
    const balanceEnabled = pp.balanceEnabled;
    if (typeof balanceEnabled !== 'boolean') return null;
    const whisperEnabled = pp.whisperEnabled;
    if (whisperEnabled !== undefined && typeof whisperEnabled !== 'boolean') return null;
    const workStatusEnabled = pp.workStatusEnabled;
    if (workStatusEnabled !== undefined && typeof workStatusEnabled !== 'boolean') return null;
    // 宠物固定（按 Web / 桌面拆分，兼容旧 fixedEnabled 输入）：可选布尔，缺省走读取侧默认 false。
    const legacyFixedEnabled = pp.fixedEnabled;
    if (legacyFixedEnabled !== undefined && typeof legacyFixedEnabled !== 'boolean') return null;
    const webFixedEnabled = pp.webFixedEnabled ?? legacyFixedEnabled;
    if (webFixedEnabled !== undefined && typeof webFixedEnabled !== 'boolean') return null;
    const desktopFixedEnabled = pp.desktopFixedEnabled ?? legacyFixedEnabled;
    if (desktopFixedEnabled !== undefined && typeof desktopFixedEnabled !== 'boolean') return null;
    const legacyHorizontalOnly = pp.horizontalOnly;
    if (legacyHorizontalOnly !== undefined && typeof legacyHorizontalOnly !== 'boolean') return null;
    const webHorizontalOnly = pp.webHorizontalOnly ?? legacyHorizontalOnly;
    if (webHorizontalOnly !== undefined && typeof webHorizontalOnly !== 'boolean') return null;
    const desktopHorizontalOnly = pp.desktopHorizontalOnly ?? legacyHorizontalOnly;
    if (desktopHorizontalOnly !== undefined && typeof desktopHorizontalOnly !== 'boolean') return null;
    const muteVoiceWhenHidden = pp.muteVoiceWhenHidden;
    if (muteVoiceWhenHidden !== undefined && typeof muteVoiceWhenHidden !== 'boolean') return null;
    const visibility = readPetVisibility(pp);
    if (!visibility) return null;
    const pos = pp.position && typeof pp.position === 'object' ? (pp.position as Record<string, unknown>) : {};
    const corner = String(pos.corner ?? '');
    if (!CORNER_SET.has(corner)) return null;
    const marginX = Number(pos.marginX);
    const marginY = Number(pos.marginY);
    if (!arePetPositionOffsetsValid(marginX, marginY)) return null;
    // 实例级人设（可选）：非空字符串才落盘（trim 后写）；空串/纯空白 = 不写该键——
    // 落盘结果是「这只宠物没有自己的覆盖」，读取侧自动回落到所属条目。
    // 清空输入框并保存会删除覆盖；非字符串输入则整包拒绝，避免静默丢弃内容。
    const rawPersona = pp.whisperPrompt;
    if (rawPersona !== undefined && rawPersona !== null && typeof rawPersona !== 'string') return null;
    const persona = typeof rawPersona === 'string' ? rawPersona.trim() : '';
    const pet: Record<string, unknown> = {
      id,
      name,
      size,
      balanceEnabled,
      whisperEnabled,
      workStatusEnabled,
      webFixedEnabled,
      desktopFixedEnabled,
      webHorizontalOnly,
      desktopHorizontalOnly,
      muteVoiceWhenHidden,
      desktopVisible: visibility.desktopVisible,
      webVisible: visibility.webVisible,
      display: visibility.display,
      position: { corner, marginX, marginY },
    };
    if (persona) pet.whisperPrompt = persona;
    if (sizePercent !== undefined && sizePercent !== null) pet.sizePercent = sizePercent;
    out.push(pet);
  }
  return out;
}
