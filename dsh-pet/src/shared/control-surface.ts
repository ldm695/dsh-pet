/** 桌宠控制端及仲裁优先级；Web < Desktop < Standalone。 */
export const CONTROL_SURFACE_PRIORITY = Object.freeze({ web: 1, desktop: 2, standalone: 3 } as const);

/** 桌面单例支持的控制端。 */
export type ControlSurface = keyof typeof CONTROL_SURFACE_PRIORITY;
