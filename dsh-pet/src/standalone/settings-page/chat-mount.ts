/**
 * 独立模式「对话」分区的浏览器入口：把 DSH 右侧栏那套面板挂到设置页上。
 *
 * 组件、状态与渲染树全部来自 client/chat，这里只补宿主那一侧：react 运行时由本包自己
 * 打包（独立环境没有 DSH 注入），文案走包内 zh 字典（无 locale 服务），样式走外链
 * CSS（页面 CSP 是 style-src 'self'，内联 style 会被拦掉）。平台 UI 原语在独立模式
 * 不可用，确认操作降级为内联提示，图片预览使用本地组件。
 * @module dsh-pet/src/standalone/settings-page/chat-mount
 */
import { createElement, useEffect, useRef, useState, type ElementType, type FC } from 'react';
import { createRoot } from 'react-dom/client';
import { zh } from '../../client/chat/locales/index.ts';
import { makePetChatPanel } from '../../client/chat/panel.ts';
import type { ChatPanelRuntime } from '../../client/chat/runtime.ts';
import { standaloneImagePreview } from './image-preview.ts';
import { createTranslator } from './translate.ts';

/** 设置页里对话面板的挂载点 id，与 chrome.ts 的容器一致。 */
const HOST_ID = 'pet-chat-root';

/**
 * 适配 ChatPanelRuntime['h'] 到 React.createElement：
 * - `createElement` 原生提取 `props.key`，避免 `jsx()` 忽略 `props.key` 导致列表项缺 key 警告；
 * - 静态数组子节点展开为可变参数传入，避免被误判为缺少 key 的动态列表。
 */
const createChatElement: ChatPanelRuntime['h'] = (type, props) => {
  if (!props) return createElement(type as ElementType);
  if (Array.isArray(props.children)) {
    const { children, ...rest } = props;
    return createElement(type as ElementType, rest, ...children);
  }
  return createElement(type as ElementType, props);
};

/** 注入给面板的 react 能力与文案；独立模式没有宿主可注入，用本包打进来的那份 react。 */
const settingsWindow = window as Window & { __dshPetChatPetId?: string };
let requestedPetId =
  settingsWindow.__dshPetChatPetId || new URLSearchParams(window.location.search).get('dshPetId') || '';

const runtime: ChatPanelRuntime = {
  h: createChatElement,
  useState,
  useEffect,
  useRef,
  t: createTranslator(zh),
  renderImagePreview: (props) => createElement(standaloneImagePreview, props),
  getInitialPetId: () => requestedPetId,
  subscribePetSelection: (listener) => {
    const onPetSelection = (event: Event): void => {
      const petId = (event as CustomEvent<{ petId?: string }>).detail?.petId;
      if (typeof petId !== 'string' || petId === '') return;
      requestedPetId = petId;
      listener(petId);
    };
    window.addEventListener('dsh-pet-chat-select', onPetSelection);
    return () => window.removeEventListener('dsh-pet-chat-select', onPetSelection);
  },
};

const host = document.getElementById(HOST_ID);
if (host !== null) {
  const applyReadiness = (ready: boolean | undefined): void => {
    const unavailable = document.getElementById('chat-ai-unavailable');
    // 未完成首次检查时保持提示隐藏；确认不可用后才显示，避免窗口初始渲染的错误闪烁。
    if (unavailable) unavailable.hidden = ready !== false;
    host.querySelectorAll<HTMLTextAreaElement>('.pet-chat-input').forEach((input) => {
      input.disabled = ready !== true;
      input.setAttribute('aria-disabled', String(ready !== true));
    });
    host.querySelectorAll<HTMLButtonElement>('.pet-chat-send').forEach((button) => {
      button.disabled = ready !== true || button.classList.contains('is-busy');
    });
    host.querySelectorAll<HTMLInputElement>('.pet-chat-file').forEach((input) => {
      input.disabled = ready !== true;
    });
  };
  const currentReadiness = (window as Window & { __dshPetAiReady?: boolean }).__dshPetAiReady;
  applyReadiness(currentReadiness);
  window.addEventListener('dsh-pet-ai-readiness', (event: Event) => {
    const ready = (event as CustomEvent<{ ready?: boolean }>).detail?.ready === true;
    applyReadiness(ready);
  });
  const Panel = makePetChatPanel(runtime) as unknown as FC;
  createRoot(host).render(createElement(Panel));
}
