/**
 * 「AI 服务商」面板：独立模式自己的模型接入配置（协议、地址、模型、密钥、测试连接与删除密钥）。
 *
 * 读写独立模式专属的 /standalone-ai/settings，与插件配置那份文件互不相干；
 * 密钥只写不回显，请求一律带本次运行的访问令牌。AI 是否可用只看地址、模型与密钥是否齐全。
 * @module dsh-pet/src/standalone/settings-page/script/ai
 */

/** 生成 AI 面板片段。 */
export function aiScript(): string {
  return `
const AI_SETTINGS_URL = '/standalone-ai/settings';
const AI_STATUS_URL = '/standalone-ai/status';
const AI_TEST_URL = '/standalone-ai/test';
const AI_BALANCE_URL = '/standalone-ai/balance';

/** 最近一次已加载或已保存的 AI 表单基线，用于还原回原值时消除未保存提示。 */
let savedAiBaseline = null;

function currentAiSnapshot() {
  return {
    protocol: protocolSelect ? protocolSelect.getValue() : 'openai-compatible',
    baseUrl: byId('baseUrl') ? byId('baseUrl').value : '',
    model: byId('model') ? byId('model').value : '',
    balanceProvider: balanceSelect ? balanceSelect.getValue() : '',
    apiKey: byId('apiKey') ? byId('apiKey').value : '',
    deepseekApiKey: byId('deepseekApiKey') ? byId('deepseekApiKey').value : '',
  };
}

function isAiDirty() {
  if (!savedAiBaseline) return false;
  const now = currentAiSnapshot();
  return (
    now.protocol !== savedAiBaseline.protocol ||
    now.baseUrl !== savedAiBaseline.baseUrl ||
    now.model !== savedAiBaseline.model ||
    now.balanceProvider !== savedAiBaseline.balanceProvider ||
    now.apiKey !== savedAiBaseline.apiKey ||
    now.deepseekApiKey !== savedAiBaseline.deepseekApiKey
  );
}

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

async function aiRequest(method, body) {
  const response = await fetch(AI_SETTINGS_URL, {
    method: method,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: body
      ? { 'X-DSH-Pet-Token': TOKEN, 'Content-Type': 'application/json' }
      : { 'X-DSH-Pet-Token': TOKEN },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    if (response.status === 403) throw new Error('打开凭据已失效。请从桌宠菜单重新打开设置。');
    if (response.status === 429) throw new Error('保存过于频繁，请稍等一分钟再试。');
    throw new Error('设置未保存。请检查接口地址、模型名称与密钥，再重试。');
  }
  return response.json();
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

function populateAi(data) {
  if (data.protocol !== undefined && protocolSelect) protocolSelect.setValue(String(data.protocol));
  for (const id of ['baseUrl', 'model']) {
    if (data[id] !== undefined && byId(id)) byId(id).value = String(data[id]);
  }
  if (data.balanceProvider !== undefined && balanceSelect) balanceSelect.setValue(String(data.balanceProvider));
  updateBalanceButton();
  byId('key-state').textContent = data.hasKey ? '已保存 · 不回显' : '尚未设置';
  byId('key-actions').hidden = data.hasKey !== true;
  byId('apiKey').value = '';
  byId('apiKey').disabled = false;
  byId('deepseek-key-state').textContent = data.hasDeepseekKey ? '已保存 · 不回显' : '尚未设置';
  byId('deepseek-key-actions').hidden = data.hasDeepseekKey !== true;
  byId('deepseekApiKey').value = '';
  byId('deepseekApiKey').disabled = false;
  savedAiBaseline = currentAiSnapshot();
  markAiDirty(false);
}

/** 把余额结果翻成一行可读文案；失败一律说明原因，不显示伪造数字。 */
function describeBalance(data) {
  if (!data || data.ok !== true) {
    if (data && data.reason === 'credential-missing') return '缺少密钥：请先保存所选服务商的 API 密钥。';
    if (data && data.reason === 'unsupported') return '该服务商不提供余额查询。';
    return data && data.message ? '查询失败：' + data.message : '查询失败，请稍后重试。';
  }
  const payload = data.data || {};
  if (data.shape === 'money' && payload.wallets) {
    return payload.wallets
      .map(function (wallet) {
        return wallet.currency + ' ' + wallet.total;
      })
      .join(' / ');
  }
  if (data.shape === 'points') return payload.total + ' ' + payload.unit;
  if (data.shape === 'windows') return '月度已用 ' + payload.monthly + '%';
  return '已取到余额数据。';
}

function wireBalanceQuery() {
  const button = byId('balance-btn');
  const result = byId('balance-result');
  button.addEventListener('click', async () => {
    if (!state.aiReady || !balanceSelect || balanceSelect.getValue() === '') return;
    button.disabled = true;
    result.parentElement.hidden = false;
    result.className = 'status';
    result.dataset.ok = '';
    result.dataset.error = '';
    result.textContent = '正在查询余额…';
    try {
      const response = await fetch(AI_BALANCE_URL, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-DSH-Pet-Token': TOKEN },
      });
      if (!response.ok) throw new Error('查询被拒绝（HTTP ' + response.status + '）');
      const data = await response.json();
      const ok = data && data.ok === true;
      if (ok) result.dataset.ok = 'true';
      else result.dataset.error = 'true';
      result.textContent = (ok ? '✓ ' : '✗ ') + describeBalance(data);
    } catch (error) {
      result.dataset.error = 'true';
      result.textContent = '✗ ' + (error && error.message ? error.message : String(error));
    } finally {
      updateBalanceButton();
    }
  });
}

function wireKeyDeleteButton(status, spec) {
  byId(spec.buttonId).addEventListener('click', async () => {
    const confirmed = await confirmDialog({
      title: spec.title,
      text: spec.text,
      confirmLabel: '删除',
      danger: true,
    });
    if (!confirmed) return;
    setStatus(status, spec.pendingText);
    try {
      populateAi(await aiRequest('POST', spec.payload));
      spec.onCleared?.();
      await refreshAiReadiness();
      setStatus(status, spec.doneText, 'ok');
    } catch (error) {
      setStatus(status, error && error.message ? error.message : String(error), 'error');
    }
  });
}

function wireTest(testBtn, testResult) {
  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    testResult.parentElement.hidden = false;
    testResult.className = 'status';
    testResult.textContent = '正在测试连接，请稍候…';
    const input = {
      protocol: protocolSelect ? protocolSelect.getValue() : 'openai-compatible',
      baseUrl: byId('baseUrl').value.trim(),
      model: byId('model').value.trim(),
      apiKey: byId('apiKey').value.trim(),
    };
    try {
      const response = await fetch(AI_TEST_URL, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-DSH-Pet-Token': TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = await response.json();
      if (data.ok) {
        testResult.dataset.ok = 'true';
        testResult.textContent = '✓ ' + data.message;
        if (data.reply) testResult.textContent += '；回复：' + data.reply;
        if (data.ready === true) {
          applyAiReadiness(true);
        } else {
          testResult.textContent += '（测试通过；请保存与测试一致的配置后启用）';
          await refreshAiReadiness();
        }
      } else {
        testResult.dataset.error = 'true';
        testResult.textContent = '✗ ' + (data.message || data.error || '测试失败');
      }
    } catch (error) {
      testResult.dataset.error = 'true';
      testResult.textContent = '✗ 请求异常：' + (error && error.message ? error.message : String(error));
    } finally {
      testBtn.disabled = false;
    }
  });
}

function wireSave(form) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await saveAllSettings();
  });
}

async function saveAiSettings() {
  const form = byId('settings');
  const status = byId('save-status');
  if (!form.reportValidity()) {
    setStatus(status, '请修正 AI 服务配置中的必填项。', 'error');
    return false;
  }
  setStatus(status, '正在保存 AI 服务…');
  const input = {
    protocol: protocolSelect ? protocolSelect.getValue() : 'openai-compatible',
    baseUrl: byId('baseUrl').value.trim(),
    model: byId('model').value.trim(),
    balanceProvider: balanceSelect ? balanceSelect.getValue() : '',
    apiKey: byId('apiKey').value,
    deepseekApiKey: byId('deepseekApiKey').value,
  };
  try {
    populateAi(await aiRequest('POST', input));
    // 保存会把草稿变成当前运行配置；再用已保存值确认模型清单，避免此前测试草稿的验证状态
    // 因为密钥不回显、空密钥沿用等表单往返细节而没有与运行配置对上。
    await verifySavedAiConnection();
    setStatus(status, 'AI 服务已保存到本机。', 'ok');
    return true;
  } catch (error) {
    setStatus(status, error && error.message ? error.message : String(error), 'error');
    return false;
  }
}

function wireAiPanel() {
  wireModelPicker();
  const status = byId('save-status');
  wireKeyDeleteButton(status, {
    buttonId: 'key-delete',
    title: '删除已保存的密钥',
    text: '删除后桌宠将无法再调用模型，需要重新填写密钥才能恢复。',
    pendingText: '正在删除密钥…',
    doneText: '已删除保存的密钥。',
    payload: { clearApiKey: true },
    onCleared: () => {
      forgetModelOptions();
      setStatus(byId('test-result'), '');
      setStatus(byId('model-result'), '');
    },
  });
  wireKeyDeleteButton(status, {
    buttonId: 'deepseek-key-delete',
    title: '删除已保存的语音密钥',
    text: '删除后 DeepSeek 语音将不可用，直到重新填写密钥。',
    pendingText: '正在删除语音密钥…',
    doneText: '已删除保存的语音密钥。',
    payload: { clearDeepseekKey: true },
  });
  wireTest(byId('test-btn'), byId('test-result'));
  wireBalanceQuery();
  wireSave(byId('settings'));
  for (const id of ['baseUrl', 'model', 'apiKey', 'deepseekApiKey']) {
    byId(id).addEventListener('input', () => markAiDirty(true));
  }
}
`;
}
