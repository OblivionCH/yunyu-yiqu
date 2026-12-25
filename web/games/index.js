/* 游戏清单：新增游戏只需复制 games/_template 目录、在此数组追加 id，无需改动应用壳 */
(function (global) {
  const GAME_LIST = ['gomoku', 'xiangqi', 'go', 'sudoku', 'jump'];
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('加载失败: ' + src));
      document.head.appendChild(s);
    });
  }
  global.GAME_LIST = GAME_LIST;
  global.loadGameModules = async function () {
    for (const id of GAME_LIST) {
      await loadScript('games/' + id + '/engine.js');
      await loadScript('games/' + id + '/index.js');
    }
  };
})(window);
