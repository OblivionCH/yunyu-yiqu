GameRegistry.register({
  id: 'sudoku',
  title: '数独',
  subtitle: '九宫填数 · 极速竞猜',
  icon: '▦',
  sides: ['你', '对手'],
  difficultyLabels: ['轻松', '竞速', '极限'],
  difficultyDesc: [
    '入门：约 30 处空格，陪练慢速填数。',
    '进阶：约 42 处空格，陪练中速竞速。',
    '大师：约 52 处空格，陪练极速挑战。'
  ],
  rules: '<ul><li><b>规则</b>：每行、每列、每个 3×3 宫内 1–9 不重复；题目保证唯一解。</li><li><b>操作</b>：点格子后按数字键或点数字盘；「草稿」记候选数。</li><li><b>对战</b>：双人同题竞速，率先正确填满者胜；蓝点标记对手进度。</li></ul>',
  modes: ['ai', 'local', 'online'],
  params: [],
  create: window.Games.sudoku
});
