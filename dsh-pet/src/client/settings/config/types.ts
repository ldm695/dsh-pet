/** 设置页配置读取器共同消费的宿主聚合形状。 */

/** `main` 是主配置，其余键对应独立宠物条目。 */
export type MergedConfig = Record<string, Record<string, unknown>>;
