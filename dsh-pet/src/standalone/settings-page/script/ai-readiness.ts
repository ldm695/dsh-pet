/**
 * Standalone 设置页的 AI 就绪状态发布与校验。
 *
 * 只同步服务端就绪结果到聊天控件和桌宠配置卡，不负责编辑或保存 AI 表单。
 * @module dsh-pet/src/standalone/settings-page/script/ai-readiness
 */

/** 生成就绪状态脚本片段，与 AI 表单共享页面 IIFE 中的状态和请求凭据。 */
export function aiReadinessScript(): string {
  return `
const AI_STATUS_URL = '/standalone-ai/status';

function markAiReadinessChecked() {
  document.documentElement.dataset.dshAiReadyChecked = 'true';
}

function publishChatAiReadiness() {
  const ready = state.aiReady === true;
  window.__dshPetAiReady = ready;
  const unavailable = byId('chat-ai-unavailable');
  if (unavailable) unavailable.hidden = ready;
  const host = byId('pet-chat-root');
  if (host) {
    host.querySelectorAll('.pet-chat-input').forEach((input) => { input.disabled = !ready; });
    host.querySelectorAll('.pet-chat-send').forEach((button) => {
      button.disabled = !ready || button.classList.contains('is-busy');
    });
    host.querySelectorAll('.pet-chat-file').forEach((input) => { input.disabled = !ready; });
  }
  window.dispatchEvent(new CustomEvent('dsh-pet-ai-readiness', { detail: { ready } }));
}

function updateBalanceButton() {
  const button = byId('balance-btn');
  if (button) button.disabled = !state.aiReady || !balanceSelect || balanceSelect.getValue() === '';
}

function applyAiReadiness(ready) {
  state.aiReady = ready === true;
  updateBalanceButton();
  if (state.globals) renderPetsPanel();
  publishChatAiReadiness();
}

async function refreshAiReadiness() {
  let ready = false;
  try {
    const response = await fetch(AI_STATUS_URL, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'X-DSH-Pet-Token': TOKEN },
    });
    if (!response.ok) throw new Error('status unavailable');
    const data = await response.json();
    ready = data && data.ready === true;
  } catch {
    ready = false;
  }
  applyAiReadiness(ready);
  return state.aiReady;
}

async function verifySavedAiConnection() {
  let ready = false;
  try {
    const response = await fetch('/standalone-ai/models', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'X-DSH-Pet-Token': TOKEN, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!response.ok) throw new Error('连接检查失败（HTTP ' + response.status + '）');
    const data = await response.json();
    const selectedModel = String(byId('model').value || '').trim();
    const selectedModelAvailable =
      data?.ok === true && Array.isArray(data.models) && data.models.some((model) => model?.id === selectedModel);
    // 页面解锁条件与主进程菜单保持一致：模型列表中存在所选项还不够，
    // 服务端也必须确认这份已保存配置当前处于就绪状态。
    ready = selectedModelAvailable && data.ready === true;
  } catch {
    ready = false;
  } finally {
    applyAiReadiness(ready);
    markAiReadinessChecked();
  }
}
`;
}
