/**
 * 页面打开时拉取宿主元信息与候选模型（`/config/meta`、`/models`）。
 * 请求失败保留空状态，不阻塞表单或模型下拉框。
 * 顺带把「组件已卸载」的判断留在 hook 里，避免请求回来往死掉的组件上写状态。
 * @module dsh-pet/src/client/settings/use-remote-data
 */
import { type ConfigMeta, loadMeta, loadModelCatalog } from './config/index.ts';
import type { ModelCatalogGroup } from './picker/index.ts';
import type { SettingsRuntime } from './runtime.ts';

/** 一次性拉取的结果。 */
export interface RemoteData {
  /** 路径与存储清单；`null` = 还没拿到或读取失败。 */
  paths: ConfigMeta | null;
  /** 候选模型清单；`null` = 还没拉到或拉取失败。 */
  catalog: ModelCatalogGroup[] | null;
  /** 候选清单拉取失败（下拉框要显示一行提示）。 */
  catalogFailed: boolean;
}

/**
 * 拉取元信息与候选清单。
 *
 * @param rt - 只用到 `useState` 与 `useEffect`。
 * @returns 三个只读结果。
 */
export function useRemoteData(rt: Pick<SettingsRuntime, 'useState' | 'useEffect'>): RemoteData {
  const { useState, useEffect } = rt;
  const [paths, setPaths] = useState<ConfigMeta | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalogGroup[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadMeta().then((meta) => {
      if (alive && meta !== null) setPaths(meta);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void loadModelCatalog().then((groups) => {
      if (!alive) return;
      if (groups === null) setCatalogFailed(true);
      else setCatalog(groups);
    });
    return () => {
      alive = false;
    };
  }, []);

  return { paths, catalog, catalogFailed };
}
