GameRegistry.register({
  id: 'gomoku',
  title: '五子棋',
  subtitle: '连珠成五 · 攻守博弈',
  icon: '●',
  sides: ['黑', '白'],
  difficultyLabels: ['随手', '攻守', '深算'],
  difficultyDesc: [
    '轻松对练：AI 只做单步判断，适合热身。',
    '攻守兼备：识别活三、冲四，会堵你的连珠。',
    '大师推演：多层威胁搜索，攻防转换极快。'
  ],
  rules: '<ul><li><b>目标</b>：先在横、竖、斜任一方向连成五子者胜。</li><li><b>操作</b>：点击交叉点落子，黑方先行。</li><li><b>联机</b>：房主执黑，访客执白，实时同步。</li></ul>',
  modes: ['ai', 'local', 'online'],
  params: [],
  create: window.Games.gomoku
});
