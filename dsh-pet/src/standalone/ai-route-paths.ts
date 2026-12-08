/**
 * Standalone AI 设置页与接口的路径契约，供本机 HTTP 路由、Electron 凭证注入及页面资源服务共用。
 * @module dsh-pet/src/standalone/ai-route-paths
 */

/** AI 设置页与其本机服务端点。 */
export const STANDALONE_AI_PATHS = {
  page: '/standalone-ai/',
  settings: '/standalone-ai/settings',
  status: '/standalone-ai/status',
  test: '/standalone-ai/test',
  models: '/standalone-ai/models',
  balance: '/standalone-ai/balance',
  settingsScript: '/standalone-ai/settings.js',
  settingsStyle: '/standalone-ai/settings.css',
  icon: '/standalone-ai/icon.png',
  chatPanel: '/standalone-ai/chat-panel.js',
} as const;

/** 设置页中需要 Electron 按令牌放行的 API 路径。 */
export const STANDALONE_AI_API_PATHS = [
  STANDALONE_AI_PATHS.settings,
  STANDALONE_AI_PATHS.status,
  STANDALONE_AI_PATHS.test,
  STANDALONE_AI_PATHS.models,
  STANDALONE_AI_PATHS.balance,
] as const;
