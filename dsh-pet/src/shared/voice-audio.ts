/**
 * 共享语音合成请求与浏览器音频资源创建；不持有播报槽、世代号或播放生命周期。
 * @module dsh-pet/src/shared/voice-audio
 */

/** 音频已就绪、当前请求已过期或宿主未返回音频。 */
export type VoiceAudioResult =
  | { readonly kind: 'stale' }
  | { readonly kind: 'invalid-response' }
  | { readonly kind: 'ready'; readonly audio: HTMLAudioElement; readonly objectUrl: string };

/** 合成与创建音频所需的显式输入。 */
export interface VoiceAudioRequest {
  /** 宿主语音合成地址。 */
  url: string;
  /** 要合成的文本。 */
  text: string;
  /** 空值表示使用宿主默认音色。 */
  voiceName: string;
  /** 音频播放音量。 */
  volume: number;
  /** 合成请求超时信号。 */
  signal: AbortSignal;
  /** 请求期间所属播报仍有效时返回 true。 */
  isCurrent: () => boolean;
}

/** 请求语音并创建未播放的音频元素；过期请求会在创建对象 URL 后立即释放它。 */
export async function createVoiceAudio(request: VoiceAudioRequest): Promise<VoiceAudioResult> {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: request.text, ...(request.voiceName ? { voice: request.voiceName } : {}) }),
    signal: request.signal,
  });
  if (!request.isCurrent()) return { kind: 'stale' };
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('audio')) {
    return { kind: 'invalid-response' };
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  if (!request.isCurrent()) {
    URL.revokeObjectURL(objectUrl);
    return { kind: 'stale' };
  }
  const audio = new Audio(objectUrl);
  audio.volume = request.volume;
  return { kind: 'ready', audio, objectUrl };
}
