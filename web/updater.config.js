/* 升级配置：GitHub 仅维护版本清单；APK 下载走镜像站，不走 GitHub 直链
 * 发布新版本时只需更新 releases/version.json 并同步镜像站文件
 */
window.UPDATER_CONFIG = {
  appVersion: '1.0.0',
  githubRepo: 'OblivionCH/yunyu-yiqu',
  manifestUrl: 'https://raw.githubusercontent.com/OblivionCH/yunyu-yiqu/main/releases/version.json',
  /* 占位符：{repo} {version} {tag} {file}；若模板以 / 结尾会自动补 {file}
   * 可在此追加云屿资源站等自建镜像，例如：
   * { name: '云屿资源站', url: 'https://你的Tailnet地址:8787/api/apps/club.yunyu.yiqu/download/{file}' }
   */
  mirrors: [
    { name: 'ghfast 镜像', url: 'https://ghfast.top/https://github.com/{repo}/releases/download/v{version}/{file}' },
    { name: 'gh-proxy 镜像', url: 'https://gh-proxy.com/https://github.com/{repo}/releases/download/v{version}/{file}' }
  ],
  checkOnStart: true
};
