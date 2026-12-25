GameRegistry.register({
  id: 'jump',
  title: '跳棋',
  subtitle: '六角星盘 · 2–6 人对弈',
  icon: '✹',
  sides: ['红', '蓝', '绿', '黄', '紫', '青'],
  difficultyLabels: ['轻松', '灵动', '大师'],
  difficultyDesc: [
    '入门：随性挑一手可行跳法，适合熟悉连跳。',
    '进阶：优先靠近对面三角，善用隔子连跳。',
    '大师：兼顾推进效率与压制对手的连跳机会。'
  ],
  modes: ['ai', 'local', 'online'],
  params: [
    {
      key: 'playerCount', title: '游戏人数', en: 'PLAYERS', syncKind: 'count',
      options: [2, 3, 4, 5, 6].map(n => ({ value: n, label: `${n}人` })),
      tip: ctx => ctx.playerCount === 2
        ? '2 人 · 对角开局，先跳入对面三角者胜'
        : `${ctx.playerCount} 人 · 各据一角轮流跳行，先入对面三角者胜`
    },
    {
      key: 'jumpRule', title: '跳棋跳法', en: 'JUMP RULE', syncKind: 'rule',
      options: [
        { value: 'seesaw', label: '对称空跳', sub: '跷跷板' },
        { value: 'adjacent', label: '传统单跳', sub: '隔一子' }
      ],
      tip: ctx => ctx.jumpRule === 'seesaw'
        ? '对称空跳：中间一颗棋子，两旁空位等距即可隔空跳'
        : '传统单跳：仅可隔着紧邻的一颗棋子跳到正后方空位'
    }
  ],
  rules: '<ul><li><b>规则</b>：六角星 121 孔，每方 10 颗棋子；可走相邻空孔或连跳。默认「对称空跳」：一个棋子在中间，两旁空位等距即可跳到对称位置；也可切为「传统单跳」（只隔相邻一子）。</li><li><b>目标</b>：率先把全部 10 颗棋子跳入对面三角者胜。</li><li><b>多人</b>：支持 2–6 人同屏轮流、人机混战或联机实时对弈。</li></ul>',
  create: window.Games.jump
});
