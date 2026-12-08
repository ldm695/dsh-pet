/** 生成宠物碎碎念与梦话，并将结果写入共享状态。 */
import { currentEnvironment } from '../environment.ts';
import { findPetInstance, readAllConfig } from '../config.ts';
import { matchMeme, pickMeme, readMemePool } from '../memes.ts';
import { generateWhisper, SLEEP_TALK_INSTRUCTION } from '../whisper.ts';
import { petSystemPrompt } from '../persona.ts';
import { configuredModel } from '../model-selection.ts';
import { pickVoiceSurface, type VoiceTarget } from '../surface.ts';
import type { HostSetup } from './setup.ts';
import type { HostContext } from './context.ts';

/** 宠物发言服务的依赖。 */
export type PetSpeechInput = { ctx: HostContext } & Pick<HostSetup, 'configPaths' | 'log' | 'memeDirsFor' | 'state'>;

/** 创建碎碎念与梦话生成服务。 */
export function createPetSpeech(deps: PetSpeechInput) {
  const { ctx, configPaths, log, memeDirsFor, state } = deps;
  const voiceTargetFor = (pet: Record<string, unknown>): VoiceTarget | undefined =>
    pickVoiceSurface(String(pet.display ?? '')) ?? undefined;

  /** 生成并发布碎碎念；手动触发可指定配图和语音目标。 */
  const publishWhisper = async (
    petId: string,
    image?: string,
    voiceTo?: VoiceTarget,
    kind: 'whisper' | 'manual' = 'manual',
  ): Promise<
    | { ok: true; text: string; image?: string }
    | { ok: false; reason: 'provider-missing' | 'generate-error' | 'unknown-pet' | 'unknown-image'; message?: string }
  > => {
    const cfg = readAllConfig(configPaths);
    const found = findPetInstance(cfg, petId);
    if (!found) return { ok: false, reason: 'unknown-pet', message: '没有这只桌宠：' + petId };
    const whisperVoiceOn = cfg.main?.voiceWhisperEnabled === true;
    const manualVoiceOn = cfg.main?.voiceEnabled === true;
    const voiceOff = kind === 'whisper' ? !whisperVoiceOn : !manualVoiceOn;
    const target = voiceOff ? undefined : (voiceTo ?? voiceTargetFor(found.pet));
    const system = petSystemPrompt(found, { now: new Date(), env: await currentEnvironment() });
    const pool = readMemePool(found.conf.memes, memeDirsFor(found.entry));
    const forced = image === undefined ? undefined : matchMeme(pool, image);
    if (image !== undefined && forced === undefined) {
      return { ok: false, reason: 'unknown-image', message: '表情包不在池内：' + image };
    }
    const meme = forced ?? (found.conf.whisperImageEnabled === true ? pickMeme(pool) : undefined);
    const result = await generateWhisper(ctx, {
      system,
      meme,
      preferred: configuredModel(found.conf, 'whisperModel'),
    });
    if (!result.ok) {
      log.warn(
        '[dsh-pet] 碎碎念生成失败 pet=' +
          petId +
          ' reason=' +
          result.reason +
          (result.message ? ' ' + result.message : ''),
      );
      return result;
    }
    state.writePet(petId, 'say', {
      text: result.text,
      ...(result.image ? { image: result.image } : {}),
      ...(target ? { voiceTo: target } : {}),
    });
    log.info(
      `[dsh-pet] 碎碎念生成成功 pet=${petId}，${result.text.length} 字` +
        (result.image ? `，配图=${result.image}` : ''),
    );
    return { ok: true, text: result.text, ...(result.image ? { image: result.image } : {}) };
  };

  /** 生成并发布梦话；不配图、不播语音、不切换动画。 */
  const publishSleepTalk = async (petId: string): Promise<boolean> => {
    const cfg = readAllConfig(configPaths);
    const found = findPetInstance(cfg, petId);
    if (!found) return false;
    const system = petSystemPrompt(found, { now: new Date(), env: await currentEnvironment() });
    const result = await generateWhisper(ctx, {
      system,
      preferred: configuredModel(found.conf, 'whisperModel'),
      instruction: SLEEP_TALK_INSTRUCTION,
    });
    if (!result.ok) {
      log.warn(
        '[dsh-pet] 梦话生成失败 pet=' +
          petId +
          ' reason=' +
          result.reason +
          (result.message ? ' ' + result.message : ''),
      );
      return false;
    }
    state.writePet(petId, 'say', { text: result.text, anim: false });
    log.info(`[dsh-pet] 梦话生成成功 pet=${petId}，${result.text.length} 字`);
    return true;
  };

  return { publishWhisper, publishSleepTalk };
}
