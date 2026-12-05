import { mountContextMenu } from '../../src/shared/menu/mount.ts';

(window as unknown as { mountContextMenu: typeof mountContextMenu }).mountContextMenu = mountContextMenu;
