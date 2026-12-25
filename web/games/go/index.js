GameRegistry.register({
  id: 'go',
  title: '围棋',
  subtitle: '围地争势 · 落子无悔',
  icon: '◉',
  sides: ['黑', '白'],
  difficultyLabels: ['初段', '中段', '高段'],
  difficultyDesc: [
    '入门：随性落子，适合体验提子与围空。',
    '进阶：重视吃子、气数与边角效率。',
    '大师：两层推演，兼顾打吃、做眼与领地。'
  ],
  modes: ['ai', 'local', 'online'],
  params: [
    {
      key: 'goSize', title: '棋盘路数', en: 'BOARD SIZE', syncKind: 'size',
      options: [
        { value: 9, label: '9 路', sub: '快棋' },
        { value: 13, label: '13 路', sub: '中盘' },
        { value: 19, label: '19 路', sub: '标准' }
      ],
      tip: ctx => {
        const komi = ctx.goSize === 19 ? 7.5 : 6.5;
        const kind = ctx.goSize === 9 ? '快棋' : (ctx.goSize === 13 ? '中盘' : '标准');
        return `${ctx.goSize} 路${kind} · 白贴 ${komi} 目 · 棋盘等比自适应`;
      }
    }
  ],
  rules: ctx => {
    const komi = ctx.goSize === 19 ? 7.5 : 6.5;
    return `<ul><li><b>规则</b>：${ctx.goSize} 路棋盘，含提子、自杀禁着、劫争禁着，白贴 ${komi} 目。</li><li><b>终局</b>：双方连续虚手或任一方点「终局」数子。</li><li><b>联机</b>：房主执黑先行，访客执白，路数由房主设定。</li></ul>`;
  },
  create: window.Games.go
});
