'use strict';
/**
 * 显示器拓扑迁移时，通过 Host 配置接口静默取消无法继续满足的屏幕锁定。
 * @module dsh-pet/runtime/electron-helper/main/confine-auto-disabler
 */

/** 创建避免并发重复写入的屏幕锁定自动关闭操作。 */
function createConfineAutoDisabler({ hostRequest, petRoute, onDisabled = () => {}, onError = () => {} }) {
  let inFlight = false;
  return async function disableConfineToScreenSilently() {
    if (inFlight) return false;
    inFlight = true;
    try {
      const res = await hostRequest('GET', petRoute + '/config');
      if (!res || res.status >= 400) return false;
      const merged = JSON.parse(res.body || '{}');
      const mainCfg = merged?.main;
      if (merged?.ok === false || !mainCfg || mainCfg.confineToScreen !== true || !Array.isArray(mainCfg.pets)) {
        return false;
      }
      const putRes = await hostRequest(
        'PUT',
        petRoute + '/config?deferRestart=1',
        JSON.stringify({ pets: mainCfg.pets, confineToScreen: false }),
      );
      if (!putRes || putRes.status >= 400) return false;
      const saved = JSON.parse(putRes.body || '{}');
      if (saved?.ok === false) return false;
      onDisabled();
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      inFlight = false;
    }
  };
}

module.exports = { createConfineAutoDisabler };
