GameRegistry.register({
  id: 'xiangqi',
  title: '中国象棋',
  subtitle: '楚河汉界 · 调兵遣将',
  icon: '帥',
  sides: ['红', '黑'],
  difficultyLabels: ['初学', '对弈', '国手'],
  difficultyDesc: [
    '入门：随机应招，方便熟悉车马炮走法。',
    '进阶：两层博弈搜索，兼顾子力与位置。',
    '大师：三层 alpha-beta + 吃子排序，护将严密。'
  ],
  rules: '<ul><li><b>规则</b>：完整支持蹩马腿、塞象眼、炮架、九宫、将帅照面与困毙。</li><li><b>操作</b>：先点己方棋子，再点高亮目标格。</li><li><b>联机</b>：房主执红先行，访客执黑。</li></ul>',
  modes: ['ai', 'local', 'online'],
  params: [],
  create: window.Games.xiangqi
});
