/**
 * 设置页语音卡的只读候选元数据：音色及语音识别提供方。
 * 请求失败保留空列表，组件卸载后忽略迟到的响应。
 * @module dsh-pet/src/client/settings/use-voice-metadata
 */
import { ROUTE_PATH } from '../../shared/constants.ts';
import type { VoiceOption } from './picker/voice-picker.ts';
import type { SettingsRuntime } from './runtime.ts';

/** 从宿主取得的语音候选项。 */
export interface VoiceMetadata {
  /** 按 provider 分组并拍平后的音色候选。 */
  voices: VoiceOption[];
  /** 可选的语音识别实现。 */
  speechProviders: { id: string; name: string }[];
}

/** 拉取语音卡不随用户配置持久化的候选数据。 */
export function useVoiceMetadata(rt: Pick<SettingsRuntime, 'useState' | 'useEffect'>): VoiceMetadata {
  const { useState, useEffect } = rt;
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [speechProviders, setSpeechProviders] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    let alive = true;
    void fetch(ROUTE_PATH + '/voice/voices')
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { providers?: { name?: string; voices?: VoiceOption[] }[] } | null) => {
        if (!alive || !body || !Array.isArray(body.providers)) return;
        setVoices(
          body.providers.flatMap((group) =>
            (Array.isArray(group.voices) ? group.voices : []).map((voice) => ({
              ...voice,
              ...(group.name === undefined ? {} : { providerName: group.name }),
            })),
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void fetch(ROUTE_PATH + '/voice/hear-providers')
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { providers?: { id: string; name: string }[] } | null) => {
        if (!alive || !body || !Array.isArray(body.providers)) return;
        setSpeechProviders(body.providers);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  return { voices, speechProviders };
}
