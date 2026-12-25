/* 新游戏模块模板
 * 1. 复制本目录为 games/<your-id>/
 * 2. 实现 engine.js：暴露 window.Games['<your-id>'] = create(cfg)
 * 3. 修改下方 manifest，并在 games/index.js 的 GAME_LIST 追加 id
 *
 * create(cfg) 需返回：
 *   apply(move, remote)  // 本地落子或远端同步，返回 bool
 *   canInteract()        // 当前是否允许本地操作
 *   undo() / hint() / resign() / finish() / pass()
 *   getState() / loadState(s) / getSnapshot() / loadSnapshot(s) / getHistory()
 *   setDifficulty(d) / setNames(arr) / destroy()
 * 回调（由 cfg 提供）：
 *   onMove(move, meta) / onState(state) / onOver(result)
 *   其中 meta = { notation, side }；result = { winner, text, reason }
 */
GameRegistry.register({
  id: 'template',
  title: '新游戏',
  subtitle: '一句话玩法介绍',
  icon: '弈',
  sides: ['先手', '后手'],
  difficultyLabels: ['入门', '进阶', '大师'],
  difficultyDesc: ['轻松体验', '攻守兼备', '深度推演'],
  rules: '<ul><li><b>规则</b>：在此填写玩法。</li></ul>',
  modes: ['ai', 'local', 'online'],
  params: [],
  create: window.Games && window.Games.template
});
