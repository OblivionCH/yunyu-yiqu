/* 游戏注册中心：所有游戏通过 manifest + create(cfg) 接入，应用壳不硬编码游戏细节 */
(function (global) {
  const games = new Map();
  const order = [];

  function register(mod) {
    if (!mod || !mod.id || typeof mod.create !== 'function') {
      throw new Error('游戏模块必须提供 id 与 create(cfg)');
    }
    if (!games.has(mod.id)) order.push(mod.id);
    games.set(mod.id, {
      id: mod.id,
      title: mod.title || mod.id,
      subtitle: mod.subtitle || '',
      icon: mod.icon || '弈',
      sides: mod.sides || ['黑', '白'],
      difficultyLabels: mod.difficultyLabels || ['入门', '进阶', '大师'],
      difficultyDesc: mod.difficultyDesc || ['', '', ''],
      rules: mod.rules || '',
      modes: mod.modes || ['ai', 'local', 'online'],
      params: mod.params || [],
      create: mod.create
    });
  }
  global.GameRegistry = {
    register,
    get: id => games.get(id) || null,
    list: () => order.map(id => games.get(id)),
    ids: () => order.slice()
  };
})(window);
