/** 配置与控制权写入路由的共享策略；Host 与桌面 Helper 必须保持同一白名单。 */
const CONFIG_METHODS = ['GET', 'PUT', 'POST', 'PATCH'];
const CONFIG_ACTION_ROUTES = [
  'pet-display',
  'pet-display/bulk',
  'pet-config',
  'grouping-center',
  'grouping-center/report',
  'grouping-center/show',
  'grouping-center/refresh',
  'grouping-center/gather',
];

/** 判定路由是否读取或修改由当前控制端独占的桌宠配置。 */
export function isSharedConfigRequest(rest: string, method: string): boolean {
  return (
    (rest === 'config' && CONFIG_METHODS.includes(method)) ||
    (CONFIG_ACTION_ROUTES.includes(rest) && method === 'POST') ||
    (rest === 'grouping-center' && method === 'GET')
  );
}
