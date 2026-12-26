/* 升级配置：GitHub 维护版本清单与 Release 资产；APK 优先走镜像站下载
 * 发布新版本：npm run bump -- 1.0.1 --notes "更新说明" → 提交并打 tag v1.0.1 → git push --tags
 * GitHub Actions 会自动签名构建 APK、创建 Release（含 version.json）并更新 releases/version.json
 */
window.UPDATER_CONFIG = {
  appVersion: '1.0.8',
  githubRepo: 'OblivionCH/yunyu-yiqu',
  manifestUrl: 'https://raw.githubusercontent.com/OblivionCH/yunyu-yiqu/main/releases/version.json',
  /* 云屿软件中心（同一局域网内的电脑上运行，端口 8787）作为首选更新源：
   * 地址无需手工填写——联机层发现电脑棋社后自动把同主机的软件中心告知升级模块 */
  mchubPkg: 'club.yunyu.yiqu',
  /* 占位符：{repo} {version} {tag} {file}；若模板以 / 结尾会自动补 {file}
   * 版本清单同样优先从镜像的 releases/latest/download/version.json 读取，raw 仅作兜底
   * 可在此追加云屿资源站等自建镜像，例如：
   * { name: '云屿资源站', url: 'https://你的Tailnet地址:8787/api/apps/club.yunyu.yiqu/download/{file}' }
   */
  mirrors: [
    { name: 'ghfast 镜像', url: 'https://ghfast.top/https://github.com/{repo}/releases/download/v{version}/{file}' },
    { name: 'gh-proxy 镜像', url: 'https://gh-proxy.com/https://github.com/{repo}/releases/download/v{version}/{file}' }
  ],
  checkOnStart: true
};
