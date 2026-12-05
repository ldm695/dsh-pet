/** 独立设置页的图片预览层：通过 Portal 脱离对话面板的裁剪区域。 */
import { createElement, useEffect, useRef, type ReactPortal } from 'react';
import { createPortal } from 'react-dom';
import type { ChatImagePreviewProps } from '../../client/chat/runtime.ts';

/** 在独立设置页渲染可由遮罩、关闭按钮或 Esc 关闭的图片预览。 */
export function standaloneImagePreview(props: ChatImagePreviewProps): ReactPortal {
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const onClose = useRef(props.onClose);
  onClose.current = props.onClose;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose.current();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        closeButton.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      previousFocus?.focus();
    };
  }, []);

  return createPortal(
    createElement('div', {
      className: 'pet-chat-lightbox',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': props.labels.dialog,
      children: [
        createElement('div', {
          key: 'mask',
          className: 'pet-chat-lightbox-mask',
          'aria-hidden': 'true',
          onMouseDown: () => onClose.current(),
        }),
        createElement('img', { key: 'image', className: 'pet-chat-lightbox-img', src: props.src, alt: props.alt }),
        createElement('button', {
          key: 'close',
          ref: closeButton,
          type: 'button',
          className: 'pet-chat-lightbox-close',
          'aria-label': props.labels.close,
          onClick: () => onClose.current(),
          children: '×',
        }),
      ],
    }),
    document.body,
  );
}
