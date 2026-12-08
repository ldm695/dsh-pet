/**
 * 对话面板样式聚合：按结构/历史、消息和输入区顺序拼接静态 CSS。
 * 注入端继续只消费 PANEL_CSS，样式顺序与单文件版本一致。
 * @module dsh-pet/src/client/chat/panel-css
 */
import { PANEL_COMPOSER_CSS } from './panel-composer-css.ts';
import { PANEL_LAYOUT_CSS } from './panel-layout-css.ts';
import { PANEL_MESSAGE_CSS } from './panel-message-css.ts';

/** 完整的对话面板样式文本。 */
export const PANEL_CSS = PANEL_LAYOUT_CSS + PANEL_MESSAGE_CSS + PANEL_COMPOSER_CSS;
