/**
 * 模型选择配置的纯校验：服务商与模型必须同时留空或同时填写。
 * Host 对外部配置和设置表单都共用此谓词；各自负责错误提示与保存策略。
 * @module dsh-pet/src/shared/model-selection
 */
import type { ModelSelection } from './types.ts';

/** 检查模型选择对象的字段形状及配对完整性。 */
export function isModelSelectionValid(value: unknown): value is ModelSelection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const selection = value as Record<string, unknown>;
  if (typeof selection.provider !== 'string' || typeof selection.model !== 'string') return false;
  return (selection.provider.trim() === '') === (selection.model.trim() === '');
}
