/**
 * 对话与记忆：串行化聊天历史事务并维护当前会话选择的宠物。
 *
 * 人设拼装由 `persona.ts` 统一负责；依赖由 apply 显式传入，模块内不读全局、不建单例。
 * @module dsh-pet/src/host/plugin/chat-memory
 */
import { generateChat } from '../chat.ts';
import { isFiniteNonNegativeNumber } from '../../shared/numeric-validation.ts';
import { chatActionNames } from '../chat-action.ts';
import { currentEnvironment } from '../environment.ts';
import { petSystemPrompt } from '../persona.ts';
import { findPetInstance, readAllConfig } from '../config.ts';
import { removeRoundsByTs, sliceMemoryRounds } from '../chat-memory-history.ts';
import type { PetImageRef } from '../image-attachment.ts';
import { limitPool, readMemePool } from '../memes.ts';
import { configuredModel } from '../model-selection.ts';
import { createMemoryOrphans } from './memory-orphans.ts';
import { createChatHistoryStore } from './chat-history-store.ts';
import { pickVoiceSurface } from '../surface.ts';
import { createPetSpeech } from './pet-speech.ts';
import type { HostSetup } from './setup.ts';
import type { HostContext } from './context.ts';
import {
  activeChatMemoryProvider,
  type ChatContent,
  type ChatContentPatch,
  type ChatTurn,
} from '../chat-memory-provider.ts';

/** 第三方召回的硬超时（ms）：到点按“不修改内容”继续生成，不拖住这一轮对话。 */
const RECALL_TIMEOUT_MS = 1500;

/** 校验召回补丁里的历史项：形状不对的整段丢弃，避免坏数据把生成打崩。 */
function isChatTurn(value: unknown): value is ChatTurn {
  const turn = value as { role?: unknown; content?: unknown; ts?: unknown } | null;
  return (
    (turn?.role === 'user' || turn?.role === 'assistant') &&
    typeof turn?.content === 'string' &&
    typeof turn?.ts === 'number'
  );
}

/** 对话与记忆的输入：装配期对象与更早的工厂。 */
export type ChatMemoryInput = {
  /** 宿主上下文（apply 收到的那一个）。 */
  ctx: HostContext;
} & Pick<HostSetup, 'configPaths'> &
  Pick<HostSetup, 'log'> &
  Pick<HostSetup, 'memeDirsFor'> &
  Pick<HostSetup, 'playback'> &
  Pick<HostSetup, 'state'> &
  Pick<HostSetup, 'userRoot'>;

/**
 * 创建对话与记忆。
 */
export function createChatMemory(deps: ChatMemoryInput) {
  const { ctx, configPaths, log, memeDirsFor, playback, state, userRoot } = deps;
  // 命令「当前桌宠」（/pet 选择、/chat 使用）：全局单值不分会话；进程内内存，重启回默认第一只
  let activePetId = '';

  const petSpeech = createPetSpeech(deps);

  // 对话记忆文件（唯一读写方 = 本进程；浏览器/桌面两端都只是客户端 → 同一实例天然共享同一份记忆）。
  // 结构双层：{ <种类桶 assetRoot ?? petId>: { <实例 id>: { messages: ChatMemoryMessage[] } } }
  const history = createChatHistoryStore({ userRoot, log });
  const { path: memoryPath, read: readMemory, write: writeMemory, withLock: withMemoryLock } = history;

  /** 对话记忆轮数（1 轮 = 1 问 1 答）：该宠物所属条目的 chatMemoryRounds（合并器已填默认）。
   *  收已解析的条目配置：调用方都已拿到 `findPetInstance` 的结果。 */
  const memoryRounds = (conf: Record<string, unknown>): number => {
    const v = Number(conf.chatMemoryRounds);
    return isFiniteNonNegativeNumber(v) ? Math.floor(v) : 5;
  };

  /**
   * 对话前修改内容：召回钩子返回要覆盖的字段，核心合并后再交给模型。
   *
   * 超时、抛错、返回非法形状都当“不修改”，只记提供者 id 与原因。
   *
   * @param petId - 目标宠物；第三方按它区分记忆空间。
   * @param content - 本轮将要发给模型的 system/history/userText。
   * @returns 合法的覆盖字段；没有可应用的字段时 undefined。
   */
  const recallPatch = async (petId: string, content: ChatContent): Promise<ChatContentPatch | undefined> => {
    const provider = activeChatMemoryProvider();
    const recall = provider?.recall;
    if (!provider || !recall) return undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), RECALL_TIMEOUT_MS);
        timer.unref?.();
      });
      const result = await Promise.race([Promise.resolve(recall.call(provider, { petId, ...content })), timeout]);
      if (!result || typeof result !== 'object') return undefined;
      const patch: { system?: string; history?: readonly ChatTurn[]; userText?: string } = {};
      if (typeof result.system === 'string') patch.system = result.system;
      if (typeof result.userText === 'string') patch.userText = result.userText;
      if (Array.isArray(result.history) && result.history.every(isChatTurn)) patch.history = result.history;
      return Object.keys(patch).length === 0 ? undefined : patch;
    } catch (error) {
      log.warn(
        '[dsh-pet] 记忆召回失败 id=' + provider.id + '：' + (error instanceof Error ? error.message : String(error)),
      );
      return undefined;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  /**
   * 落盘后接收这一轮问答：核心不等待，失败只记提供者 id 与原因。
   *
   * @param petId - 目标宠物。
   * @param turn - 本轮问答与元信息；action/image 只是名字，不含素材本体。
   */
  const captureTurn = (
    petId: string,
    turn: { userText: string; replyText: string; action?: string; image?: string; ts: number },
  ): void => {
    const provider = activeChatMemoryProvider();
    const capture = provider?.capture;
    if (!provider || !capture) return;
    void Promise.resolve()
      .then(() => capture.call(provider, { petId, ...turn }))
      .catch((error) => {
        log.warn(
          '[dsh-pet] 记忆接收失败 id=' + provider.id + '：' + (error instanceof Error ? error.message : String(error)),
        );
      });
  };

  /** 与某只宠物对话：截取最近记忆 → 生成回复 → 写入记忆 → 写进 S 的 pets.<id>.say。
   *  供 POST /chat 与 /chat 命令共用（锁内读写，防两端交错写盘）；成功带回回复文本。 */
  const chatWithPet = async (
    petId: string,
    text: string,
    image?: PetImageRef,
  ): Promise<
    | { ok: true; text: string; image?: string }
    | { ok: false; reason: 'provider-missing' | 'generate-error' | 'unknown-pet'; message?: string }
  > => {
    // 环境（城市 + 天气）在锁外查：它是网络往返，压进 withMemoryLock 会把别的对话一起堵住
    const env = await currentEnvironment();
    return withMemoryLock(async () => {
      const cfg = readAllConfig(configPaths);
      const found = findPetInstance(cfg, petId);
      // 宠物在「校验那次读」与这里之间被删了——本函数还要先排 withMemoryLock 的串行队列，
      // 窗口可能是秒级，所以这一支真会命中。明确失败：不生成、不写记忆也不写叶子，
      // 否则会在 memory.json 里永久留下一个已删宠物的分桶，外加一只幽灵叶子。
      if (!found) return { ok: false, reason: 'unknown-pet', message: '没有这只桌宠：' + petId };
      const rounds = memoryRounds(found.conf);
      // 配图：开关关闭 → 空池（指令与解析都不介入）；目录链按所属条目取。
      // 张数上限（chatImageLimit，0 = 不限制）：整张清单每条消息都要附，截断后费用上限可控。
      const pool =
        found.conf.chatImageEnabled === true
          ? limitPool(readMemePool(found.conf.memes, memeDirsFor(found.entry)), Number(found.conf.chatImageLimit))
          : [];
      // 动作名单：开关开启才取（关掉 = 不注入也不解析）；名单本身为空（没配 categories）同样等于关闭。
      const actions = found.conf.chatAnimationEnabled === true ? chatActionNames(found.conf.animations) : [];
      const mem = await readMemory();
      // 坏结构（数组/标量）按空桶重建；messages 不是数组的条目按新会话处理，避免 push 到坏对象上崩溃
      const bucket =
        mem[found.entry] && typeof mem[found.entry] === 'object' && !Array.isArray(mem[found.entry])
          ? mem[found.entry]
          : (mem[found.entry] = {});
      const existing = bucket[petId];
      if (existing !== undefined && (!existing || !Array.isArray(existing.messages))) {
        log.error(`[dsh-pet] 记忆结构异常（messages 不是数组）pet=${petId}，按新会话处理：${memoryPath}`);
      }
      const entry = existing && Array.isArray(existing.messages) ? existing : (bucket[petId] = { messages: [] });
      // rounds = 0（用户关掉历史）→ 空历史；否则截尾部 rounds 轮（1 轮 = 1 问 1 答）。
      // 不能写 slice(-rounds * 2)：-0 在 JS 里 === 0，slice(-0) 返回整个数组而不是空。
      const list = sliceMemoryRounds(entry.messages, rounds);
      // 人设：实例级 whisperPrompt 优先，没写回落所属条目（与碎碎念同一拼装）。
      // 有历史才追加【历史】段：没有历史时那段话在描述不存在的前缀，只会误导模型。
      const system = petSystemPrompt(found, { now: new Date(), historyTimes: list.length > 0, env });
      // 图片只记尺寸与字节数（不记 base64）：模型不支持读图时 dsh-llm 会把它投影成占位文本，靠这行日志定位
      if (image !== undefined) {
        log.info(
          `[dsh-pet] 对话附带图片 pet=${petId}，${image.width}x${image.height}，${image.bytes} 字节` +
            '（模型不支持读图时内核会以占位文本代替）',
        );
      }
      // 第三方记忆：对话前修改内容；失败或超时降级为原内容（见 recallPatch）。
      const patch = await recallPatch(petId, {
        system,
        history: list.map(({ role, content, ts }) => ({ role, content, ts })),
        userText: text,
      });
      // 模型：条目配置的 chatModel 优先（留空 = 不指定）；生成侧失败会回落到当前对话的模型重试一次
      const generated = await generateChat({
        ctx,
        system: patch?.system ?? system,
        history: patch?.history ?? list,
        userText: patch?.userText ?? text,
        pool,
        actions,
        preferred: configuredModel(found.conf, 'chatModel'),
        image,
      });
      if (!generated.ok) return generated;
      const now = Date.now();
      // 用户上传的图只存不送：记忆要能还原「这一轮带过图」（聊天记录存档），但不把图本体重发给模型；
      // AI 配的图只回填名称标记（见 chat.ts 的 historyMarkersOf），同样不带图本体。
      entry.messages.push({ role: 'user', content: text, ts: now, ...(image ? { image } : {}) });
      entry.messages.push({
        role: 'assistant',
        content: generated.text,
        ts: now,
        ...(generated.image ? { meme: generated.image } : {}),
        // 动作名与配图名同类：落盘只存名字，回放历史时由 chat.ts 以 [动作:名] 回填——
        // 否则模型记不得自己演过什么，用户说「换一个」它无从判断
        ...(generated.action ? { action: generated.action } : {}),
      });
      await writeMemory(mem);
      // 第三方记忆：落盘后异步接收；不等待、失败只记日志，不能影响这一轮回复。
      captureTurn(petId, {
        userText: text,
        replyText: generated.text,
        ts: now,
        ...(generated.action !== undefined ? { action: generated.action } : {}),
        ...(generated.image !== undefined ? { image: generated.image } : {}),
      });
      // 动作先写：与 POST /anim 同一条写回链路（记录 + anim 叶子），渲染端据此播放并回报执。
      if (generated.action !== undefined) {
        const record = playback.create(petId, generated.action);
        state.writePet(petId, 'anim', { name: generated.action, playbackId: record.playbackId });
      }
      // 回复写进 S（与碎碎念同一个叶子：前端本来就是同一条展示链路）。
      // 该由哪一端念按这只宠物的 display 推：对话请求带的是 surface=any，本来就没有具体的一端可用。
      // 对话回复归「手动播报」：用户发了消息才有的这一句，由 voiceEnabled 决定念不念。
      const replyVoiceTo =
        cfg.main?.voiceEnabled === true ? (pickVoiceSurface(String(found.pet.display ?? '')) ?? undefined) : undefined;
      // 只有动作没有正文（模型只写了标记）→ 不写 say，避免弹一个空气泡。
      if (generated.text !== '') {
        state.writePet(petId, 'say', {
          text: generated.text,
          ...(generated.image ? { image: generated.image } : {}),
          // 带动作时显式关掉碎碎念动画：气泡照弹，但不把刚点播的动作顶掉
          ...(generated.action !== undefined ? { anim: false } : {}),
          ...(replyVoiceTo ? { voiceTo: replyVoiceTo } : {}),
        });
      }
      // 同一份文本随返回值带出（叶子照写，不是二选一）
      return { ok: true as const, text: generated.text, ...(generated.image ? { image: generated.image } : {}) };
    });
  };

  /** 删除某只宠物的对话记忆：`ts` 缺省 = 清空全部，给了 ts = 只删命中的轮（一轮两条共享 ts，成对删）。
   *  与对话共用同一条串行队列——删除不会插进一次回复的读-改-写中间，也不会被它覆盖写回。
   *  删空的宠物连叶子与空条目一起摘掉：否则 memory.json 里会永久堆着空对象，看不出这里曾有历史。 */
  const deleteHistory = async (
    petId: string,
    ts?: readonly number[],
  ): Promise<{ ok: true; removed: number } | { ok: false; reason: 'unknown-pet'; message: string }> =>
    withMemoryLock(async () => {
      const cfg = readAllConfig(configPaths);
      const found = findPetInstance(cfg, petId);
      // 与对话同一支：宠物随时可能被删，明确失败，不在文件里留没人消费的分桶
      if (!found) return { ok: false as const, reason: 'unknown-pet' as const, message: '没有这只桌宠：' + petId };
      const mem = await readMemory();
      const byPet = mem[found.entry];
      const before = byPet?.[petId]?.messages;
      const list = Array.isArray(before) ? before : [];
      const kept = ts === undefined ? [] : removeRoundsByTs(list, ts).messages;
      const removed = list.length - kept.length;
      if (removed > 0) {
        const leaf = byPet?.[petId];
        if (kept.length > 0 && leaf !== undefined) {
          leaf.messages = kept;
        } else if (byPet !== undefined) {
          // 清空（或本来就只剩坏数据）：摘掉宠物叶子；条目空了连条目一起摘
          delete byPet[petId];
          if (Object.keys(byPet).length === 0) delete mem[found.entry];
        }
        await writeMemory(mem);
      }
      // 只记数量与动作，不打正文（记忆内容是用户隐私）
      log.info(`[dsh-pet] 删除对话记忆 pet=${petId}，removed=${removed}` + (ts === undefined ? '（清空）' : ''));
      return { ok: true as const, removed };
    });

  /** 已删宠物残留历史的查询与清理（判定与读写细节见 ./memory-orphans）。 */
  const { orphanHistory, deleteOrphans } = createMemoryOrphans({
    configPaths,
    readMemory,
    writeMemory,
    withLock: withMemoryLock,
    log,
  });

  /** 当前活跃宠物 id（会话事件写入，余额与碎念读取）。 */
  const getActivePetId = (): string => activePetId;

  /** 改写当前活跃宠物 id。 */
  const setActivePetId = (id: string): void => {
    activePetId = id;
  };
  return {
    memoryPath,
    readMemory,
    memoryRounds,
    ...petSpeech,
    chatWithPet,
    deleteHistory,
    orphanHistory,
    deleteOrphans,
    getActivePetId,
    setActivePetId,
  };
}
/** 对话与记忆的产出（供下游工厂按需 Pick）。 */
export type ChatMemory = ReturnType<typeof createChatMemory>;
