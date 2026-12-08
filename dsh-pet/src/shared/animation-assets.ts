/** 生成桌面宠物动画素材目录的请求前缀。 */
export function animationAssetBaseUrl(baseUrl: string, assetRoot: string, petId: string): string {
  const root = assetRoot === '' ? petId : assetRoot;
  return baseUrl + '/thumb/' + encodeURIComponent(root) + '/';
}
