/* 云屿弈趣 — 应用壳（由 GameRegistry 驱动，不含任何具体游戏逻辑） */
(async function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  await loadGameModules();
  if (!GameRegistry.list().length) {
    document.body.innerHTML = '<p style="padding:40px;text-align:center">游戏模块加载失败</p>';
    return;
  }

  /* 昵称库：首次进入自动随机起名并记住，用户可在「联机」面板修改或点「随机」换一个 */
  const NAME_POOL = [
    '松间客', '烂柯人', '观棋不语', '落子无悔', '手谈', '坐隐', '忘忧', '清乐',
    '青岚', '听雨', '云舟', '一苇', '竹影', '石桥', '寒山', '拾光',
    '长风', '明月', '清和', '子期', '空山', '新雨', '云深', '白露',
    '青瓷', '木野', '南柯', '扶摇', '北冥', '行舟', '望舒', '照野',
    '疏影', '暗香', '归雁', '平沙', '落霞', '秋水', '长天', '山色',
    '溪声', '松风', '竹露', '荷香', '梅影', '琴心', '杏花', '烟雨',
    '小桥', '流水', '古渡', '斜阳', '远帆', '渔火', '客船', '江枫',
    '夜泊', '听涛', '问竹', '寻梅', '踏雪', '煮茶', '焚香', '玄素',
    '方圆', '九宫', '楚河', '汉界', '弈秋', '野鹤', '东坡', '云岫'
  ];
  const OLD_DEFAULT_NAME = '棋友';
  function randomPlayerName(except) {
    let name = NAME_POOL[0];
    for (let i = 0; i < 20; i++) {
      name = NAME_POOL[Math.floor(Math.random() * NAME_POOL.length)];
      if (name !== except) break;
    }
    return name;
  }
  const savedName = String(Platform.store.get('yiqi_name') || '').trim();
  const initialName = (savedName && savedName !== OLD_DEFAULT_NAME) ? savedName.slice(0, 12) : randomPlayerName();
  Platform.store.set('yiqi_name', initialName);

  const state = {
    gameKey: GameRegistry.list()[0].id,
    difficulty: Number(Platform.store.get('yiqi_diff', '1')) || 1,
    mode: 'ai', goSize: 9, playerCount: 2, jumpRule: 'seesaw',
    name: initialName,
    room: null, seat: null, peerName: '', peerOnline: false, seats: [],
    started: false, game: null, pendingPuzzle: null,
    onlineUsers: [], outgoingInvite: null, incomingInvite: null
  };
  let toastTimer = null;
  const meta = () => GameRegistry.get(state.gameKey);
  const gameTitle = () => state.gameKey === 'go' ? `围棋（${state.goSize} 路）` : meta().title;

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }
  function placeholder(title, sub, icon) {
    const host = $('board-host');
    host.classList.remove('sudoku-board', 'xiangqi-board');
    host.innerHTML = `<div class="board-placeholder"><div class="ph-icon">${icon || '弈'}</div><h3>${title}</h3><p>${sub}</p></div>`;
  }
  function destroyGame() {
    if (state.game) { state.game.destroy(); state.game = null; }
    $('board-host').innerHTML = '';
  }
  function refreshActions() {
    const wait = state.mode === 'online' && !state.started;
    const online = state.mode === 'online';
    $('btn-undo').disabled = wait || online;
    $('btn-hint').disabled = wait || online;
    $('btn-resign').disabled = wait || !state.started;
    $('btn-restart').disabled = wait;
    $('btn-pass').disabled = wait || !(state.game && state.game.canInteract());
    $('btn-finish').disabled = wait;
  }

  function startGame(extra) {
    destroyGame();
    state.started = true;
    const key = state.gameKey, m = meta(), host = $('board-host');
    host.classList.toggle('sudoku-board', key === 'sudoku');
    host.classList.toggle('xiangqi-board', key === 'xiangqi');
    document.querySelector('.stage').classList.toggle('jump-stage', key === 'jump');
    const cfg = {
      container: host,
      mode: state.mode,
      seat: state.seat === null ? 0 : state.seat,
      difficulty: state.difficulty,
      size: state.goSize,
      playerCount: state.playerCount,
      jumpRule: state.jumpRule,
      names: state.mode === 'online' ? state.seats : null,
      puzzle: (extra && extra.puzzle) || state.pendingPuzzle || null,
      onMove: (move, info) => {
        addMoveChip(info);
        if (state.mode === 'online' && state.room && state.peerOnline) {
          Net.send({ type: 'relay', payload: { kind: 'move', move, notation: info.notation, side: info.side } });
        }
      },
      onState: updateState,
      onOver: showResult
    };
    state.pendingPuzzle = null;
    updateChrome();
    state.game = m.create(cfg);
    if (!state.game) toast('游戏模块加载失败');
    $('result-overlay').hidden = true;
    if (state.game && state.game.getState) updateState(state.game.getState());
  }

  function chipClass(side) {
    if (state.gameKey === 'xiangqi') return side === 0 ? 'red' : 'black';
    if (state.gameKey === 'sudoku') return 'blue';
    return side === 0 ? 'black' : 'white';
  }
  function addMoveChip(info) {
    const list = $('move-list');
    const empty = list.querySelector('.empty');
    if (empty) empty.remove();
    const chip = document.createElement('span');
    chip.className = 'move-chip ' + chipClass(info.side);
    if (state.gameKey === 'jump' && state.game) {
      const p = state.game.getState().players[info.side];
      if (p) chip.style.borderLeftColor = p.color;
    }
    chip.textContent = info.notation;
    list.appendChild(chip);
    $('move-count').textContent = list.children.length + ' 手';
    list.scrollTop = list.scrollHeight;
  }
  function renderMovesFrom(items) {
    clearMoves();
    for (const text of items || []) {
      const list = $('move-list');
      const empty = list.querySelector('.empty');
      if (empty) empty.remove();
      const chip = document.createElement('span');
      chip.className = 'move-chip';
      chip.textContent = text;
      list.appendChild(chip);
    }
    $('move-count').textContent = (items ? items.length : 0) + ' 手';
  }
  function clearMoves() {
    $('move-list').innerHTML = '<span class="empty">尚未落子</span>';
    $('move-count').textContent = '0 手';
  }

  function updateState(info) {
    const m = meta();
    const waiting = state.mode === 'online' && !state.peerOnline;
    const isAI = state.mode === 'ai';
    let topName, bottomName, topMeta, bottomMeta, topTurn = '等待', bottomTurn = '等待';

    if (state.gameKey === 'jump') {
      const roster = $('player-roster');
      if (!info.players || !info.players.length) { roster.hidden = true; refreshActions(); return; }
      roster.hidden = false;
      roster.innerHTML = info.players.map(p => {
        const cls = 'roster-chip' + (p.current ? ' current' : '') + (p.active ? '' : ' out');
        const who = p.name + (isAI && p.seat !== 0 ? ' · AI' : '');
        return `<div class="${cls}"><i class="swatch" style="background:${p.color}"></i><b>${p.sideName}</b><span>${esc(who)}</span><small>${p.done}/10</small></div>`;
      }).join('');
      const cur = info.players[info.turn];
      $('banner-text').textContent = state.mode === 'online'
        ? `房间 ${state.room || '----'} · ${state.playerCount} 人同场跳棋`
        : (info.over ? '对局结束' : (cur ? `轮到 ${cur.sideName}（${cur.name}）行棋` : '跳棋'));
      refreshActions();
      return;
    }
    $('player-roster').hidden = true;

    if (state.gameKey === 'sudoku') {
      const p = info.extra || {};
      const rivalP = isAI ? p.aiProgress : p.rivalProgress;
      topName = isAI ? '棋社陪练' : (state.peerName || '对手');
      bottomName = state.mode === 'online' ? state.name : '你';
      topMeta = `已推进 ${rivalP || 0} / 81 格 · 同题竞速`;
      bottomMeta = `已填 ${p.filled || 0} / 81 格 · 提示 ${p.hints || 0} 次`;
      topTurn = info.over ? '已结束' : '竞速中';
      bottomTurn = info.over ? '已结束' : '你来填数';
    } else {
      const sideIdx = isAI ? 1 : (state.mode === 'local' ? 1 : (state.seat === 0 ? 1 : 0));
      const mySide = isAI ? 0 : (state.mode === 'local' ? 0 : (state.seat === 0 ? 0 : 1));
      topName = isAI ? '电脑棋手 · ' + m.difficultyLabels[state.difficulty - 1]
        : (state.mode === 'local' ? '后手玩家' : (state.peerName || '等待对手'));
      bottomName = state.mode === 'online' ? state.name : (state.mode === 'local' ? '先手玩家' : '你');
      topMeta = `执${m.sides[sideIdx]} · ${gameTitle()}`;
      bottomMeta = `执${m.sides[mySide]} · ${gameTitle()}`;
      if (info.over) { topTurn = '对局结束'; bottomTurn = '对局结束'; }
      else {
        topTurn = info.turn === sideIdx ? (isAI ? '思考中…' : '轮到对手') : '等待';
        bottomTurn = info.turn === mySide ? '轮到你' : '等待';
      }
    }
    if (waiting) { topTurn = '等待中'; bottomTurn = '等待中'; }
    $('top-name').textContent = topName;
    $('bottom-name').textContent = bottomName;
    $('top-meta').textContent = topMeta;
    $('bottom-meta').textContent = bottomMeta;
    $('top-turn').textContent = topTurn;
    $('bottom-turn').textContent = bottomTurn;
    $('top-turn').classList.toggle('active', topTurn.includes('轮到') || topTurn.includes('思考') || topTurn === '竞速中');
    $('bottom-turn').classList.toggle('active', bottomTurn.includes('轮到你') || bottomTurn === '你来填数');

    const a = $('top-avatar'), b = $('bottom-avatar');
    if (state.gameKey === 'xiangqi') {
      const bottomRed = state.mode !== 'online' || state.seat === 0;
      a.textContent = bottomRed ? '黑' : '红';
      b.textContent = bottomRed ? '红' : '黑';
      a.classList.toggle('dark', bottomRed);
      b.classList.toggle('dark', !bottomRed);
    } else if (state.gameKey === 'sudoku') {
      a.textContent = '竞'; b.textContent = '数'; a.classList.remove('dark'); b.classList.add('dark');
    } else {
      const topBlack = isAI ? true : (state.mode === 'local' ? false : (state.seat === 0 ? false : true));
      a.textContent = topBlack ? '黑' : '白';
      b.textContent = topBlack ? '白' : '黑';
      a.classList.toggle('dark', topBlack);
      b.classList.toggle('dark', !topBlack);
    }
    refreshActions();
  }

  /* ── 注册中心驱动的界面渲染 ── */
  function renderGameNav() {
    $('game-nav').innerHTML = GameRegistry.list().map(g => `
      <button class="game-card${g.id === state.gameKey ? ' active' : ''}" data-game="${esc(g.id)}" title="${esc(g.title)}">
        <span class="game-icon">${esc(g.icon)}</span>
        <span class="game-info"><strong>${esc(g.title)}</strong><small>${esc(g.subtitle)}</small></span>
        <span class="game-arrow">›</span>
      </button>`).join('');
    $('game-nav').querySelectorAll('.game-card').forEach(btn => {
      btn.addEventListener('click', () => selectGame(btn.dataset.game));
    });
  }
  function selectGame(id) {
    if (state.gameKey === id || !GameRegistry.get(id)) return;
    if (state.mode === 'online' && state.room) {
      Net.send({ type: 'leave' });
      Object.assign(state, { room: null, seat: null, peerName: '', peerOnline: false, started: false });
      updateRoomUI();
      toast('已退出房间，切换游戏');
    }
    state.gameKey = id;
    clearMoves();
    if (state.mode === 'online') {
      state.started = false;
      placeholder(state.gameKey === 'jump' ? '联机多人跳棋' : '联机对弈',
        state.gameKey === 'jump' ? `创建 ${state.playerCount} 人房间或输入房间号`
          : '创建房间或输入好友的房间号，开始联机' + meta().title, '邀');
      updateState({ turn: 0, over: null, players: [], history: [] });
      updateChrome();
    } else startGame();
  }

  function renderParams() {
    const m = meta(), host = $('params-host');
    host.innerHTML = m.params.map(p => {
      const cols = p.options.length > 3 ? ' cols-5' : (p.options.length === 2 ? ' cols-2' : '');
      return `<div class="panel">
        <div class="panel-title"><span>${esc(p.title)}</span><small>${esc(p.en || '')}</small></div>
        <div class="opt-grid${cols}" data-param="${esc(p.key)}">
          ${p.options.map(o => `<button class="opt-btn${String(state[p.key]) === String(o.value) ? ' active' : ''}" data-value="${esc(o.value)}"><b>${esc(o.label)}</b>${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</button>`).join('')}
        </div>
        <p class="size-tip" data-tip="${esc(p.key)}">${esc(typeof p.tip === 'function' ? p.tip(state) : (p.tip || ''))}</p>
      </div>`;
    }).join('');
    host.querySelectorAll('.opt-grid').forEach(grid => {
      grid.querySelectorAll('.opt-btn').forEach(btn => {
        btn.addEventListener('click', () => changeParam(grid.dataset.param, btn.dataset.value));
      });
    });
  }
  function changeParam(key, raw) {
    const p = meta().params.find(x => x.key === key);
    if (!p) return;
    let value = raw;
    if (p.options[0] && typeof p.options[0].value === 'number') value = Number(raw);
    if (String(state[key]) === String(value)) return;

    if (state.mode === 'online' && state.room) {
      if (state.seat !== 0) return toast('对局设置由房主设定');
      if (p.syncKind === 'count' && state.peerOnline) return toast('请先退出房间，再选择人数重新创建');
      state[key] = value;
      if (p.syncKind === 'size') {
        Net.send({ type: 'relay', payload: { kind: 'size', size: value, difficulty: state.difficulty } });
        resetLocalForOnline();
        toast(`棋盘切换为 ${value} 路，双方重新开局`);
      } else if (p.syncKind === 'rule') {
        Net.send({ type: 'relay', payload: { kind: 'rule', jumpRule: value, playerCount: state.playerCount, difficulty: state.difficulty } });
        resetLocalForOnline();
        toast(`跳法切换为「${value === 'seesaw' ? '对称空跳' : '传统单跳'}」，双方重新开局`);
      } else {
        updateChrome();
        toast(`${p.title}：${value} 人`);
      }
      updateRoomUI();
      return;
    }
    state[key] = value;
    if (state.started) { clearMoves(); startGame(); }
    else updateChrome();
    toast(`${p.title}：${(p.options.find(o => String(o.value) === String(value)) || {}).label || value}`);
  }

  function showResult(res) {
    $('result-emblem').textContent = res.winner === -1 ? '和' : '胜';
    $('result-title').textContent = res.winner === -1 ? '握手言和' : '对局结束';
    $('result-detail').textContent = (res.text || '') + (res.reason ? ' · ' + res.reason : '');
    $('result-overlay').hidden = false;
    refreshActions();
  }

  function updateChrome() {
    const key = state.gameKey, m = meta();
    renderGameNav();
    renderParams();
    document.querySelectorAll('.diff-btn').forEach(el => el.classList.toggle('active', Number(el.dataset.diff) === state.difficulty));
    m.difficultyLabels.forEach((t, i) => { $('diff-label-' + (i + 1)).textContent = t; });
    $('diff-desc').textContent = m.difficultyDesc[state.difficulty - 1] || '';
    document.querySelector('.stage').classList.toggle('jump-stage', key === 'jump');
    $('player-roster').hidden = key !== 'jump';
    $('btn-pass').hidden = key !== 'go';
    $('btn-finish').hidden = key !== 'go';
    $('rules-box').innerHTML = typeof m.rules === 'function' ? m.rules(state) : m.rules;
    document.querySelectorAll('.mode-btn').forEach(el => el.classList.toggle('active', el.dataset.mode === state.mode));
    $('banner-text').textContent = state.mode === 'online'
      ? (state.room ? (key === 'jump' ? `房间 ${state.room} · ${state.playerCount} 人跳棋` : `房间 ${state.room} · 邀友对弈`)
        : '创建房间，与好友实时对弈')
      : (state.mode === 'local' ? (key === 'jump' ? `${state.playerCount} 人同屏轮流 · 跳棋` : '同屏轮流 · 面对面手谈')
        : `与「${m.difficultyLabels[state.difficulty - 1]}」电脑棋手对弈`);
    $('net-label').textContent = netStatusLabel(Net.status, Net.connected);
    $('net-chip').className = 'net-chip ' + (Net.connected ? 'online' : 'offline');
    const cfg = Platform.getServerConfig();
    const src = Platform.serverSource();
    const lobby = Platform.lobbyInfo();
    const srcLabel = src === 'auto' ? '局域网自动发现' : (src === 'manual' ? '手动指定'
      : (src === 'page' ? '当前页面' : (src === 'query' ? '链接指定' : '')));
    if (lobby && lobby.kind === 'self') {
      $('server-tip').textContent = '本机已自动成为大厅主机（无需电脑）：同一 Wi-Fi / 热点下的好友打开游戏就会出现在上方在线棋友列表。';
    } else if (lobby && lobby.kind === 'peer') {
      $('server-tip').textContent = '已自动互联到附近设备「' + (lobby.name || '同一网络设备') + '」的大厅（' + lobby.host + '）。';
    } else if (lobby && lobby.kind === 'desktop') {
      $('server-tip').textContent = '已自动发现并连接电脑棋社服务 ' + (cfg ? (cfg.secure ? 'https://' : 'http://') + cfg.host : '') + '。';
    } else {
      $('server-tip').textContent = cfg
        ? '服务器：' + (cfg.secure ? 'https://' : 'http://') + cfg.host + (srcLabel ? ' · ' + srcLabel : '')
        : (Platform.isNative
          ? '正在寻找同一 Wi-Fi 下的棋友：请确认双方连接同一 Wi-Fi（或同一手机热点）并都已打开游戏。'
          : '单机游戏可正常使用；联机请先连接服务器。');
    }
    if (lobby && (lobby.kind === 'self' || lobby.kind === 'peer')) {
      $('lan-hint').innerHTML = '同一 Wi-Fi（或同一手机热点）下，好友打开游戏就会出现在「在线棋友」列表，直接点击邀请即可，无需填写任何地址。';
    } else if (cfg) {
      $('lan-hint').innerHTML = '好友打开：<b>' + esc(Net.lanUrl()) + '</b>';
    } else {
      $('lan-hint').textContent = '请先配置联机服务器地址';
    }
    $('lan-hint-2').innerHTML = $('lan-hint').innerHTML;
    refreshActions();
  }

  function updateRoomUI() {
    const inRoom = !!state.room;
    /* 房间内锁定当前大厅主机，避免对局中途因新设备加入或主机选举变化而掉线迁移 */
    Net.pin(inRoom);
    $('room-idle').hidden = inRoom;
    $('room-active').hidden = !inRoom;
    const badge = $('room-badge');
    if (!inRoom) { badge.textContent = '未开启'; badge.className = 'badge'; updateChrome(); return; }
    $('room-code').textContent = state.room;
    const status = $('room-status');
    if (state.peerOnline) {
      badge.textContent = '对弈中'; badge.className = 'badge live';
      const joined = (state.seats || []).filter(Boolean);
      status.textContent = state.playerCount > 2 || state.gameKey === 'jump'
        ? `已入席 ${joined.length}/${state.playerCount} 人 · ${joined.join('、')}`
        : '对手：' + (state.peerName || '棋友') + ' · 实时同步';
      status.classList.add('live');
    } else {
      badge.textContent = '等待中'; badge.className = 'badge wait';
      status.textContent = state.playerCount > 2 ? `等待棋友加入（${state.playerCount} 人房）…` : '等待对手加入房间…';
      status.classList.remove('live');
    }
    updateChrome();
  }

  /* ── 抽屉 ── */
  const compactMQ = matchMedia('(max-width: 1100px)');
  let activeTab = 'play';
  function applyDrawerTabs() {
    const compact = compactMQ.matches;
    document.querySelectorAll('.drawer-section').forEach(sec => {
      sec.hidden = compact && sec.dataset.panel !== activeTab;
    });
    document.querySelectorAll('.drawer-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === activeTab));
  }
  function openDrawer(tab) {
    if (tab) activeTab = tab;
    applyDrawerTabs();
    $('drawer').classList.add('open');
    if (compactMQ.matches) $('drawer-backdrop').hidden = false;
  }
  function closeDrawer() {
    $('drawer').classList.remove('open');
    $('drawer-backdrop').hidden = true;
  }
  compactMQ.addEventListener('change', () => { if (!compactMQ.matches) closeDrawer(); applyDrawerTabs(); });
  $('btn-drawer').addEventListener('click', () => $('drawer').classList.contains('open') ? closeDrawer() : openDrawer());
  $('btn-drawer-close').addEventListener('click', closeDrawer);
  $('drawer-backdrop').addEventListener('click', closeDrawer);
  $('drawer-tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b) { activeTab = b.dataset.tab; applyDrawerTabs(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (maxMode) { userMax = true; autoMax = false; setMaximized(false); }
      else closeDrawer();
    }
  });

  /* ── 难度 / 模式 ── */
  document.querySelectorAll('.diff-btn').forEach(btn => btn.addEventListener('click', () => {
    const d = Number(btn.dataset.diff);
    if (d === state.difficulty) return;
    state.difficulty = d;
    Platform.store.set('yiqi_diff', d);
    if (state.mode === 'online' && state.peerOnline) {
      Net.send({ type: 'relay', payload: { kind: 'settings', difficulty: d, goSize: state.goSize,
        playerCount: state.playerCount, jumpRule: state.jumpRule } });
      resetLocalForOnline();
      toast('难度同步为「' + meta().difficultyLabels[d - 1] + '」，双方重新开局');
    } else {
      if (state.game) state.game.setDifficulty(d);
      if (state.started) { clearMoves(); startGame(); }
      else updateChrome();
      toast('难度：' + meta().difficultyLabels[d - 1]);
    }
  }));

  document.querySelectorAll('.mode-btn').forEach(btn => btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    if (mode === state.mode) return;
    if (state.room) { Net.send({ type: 'leave' }); Object.assign(state, { room: null, seat: null, peerOnline: false, peerName: '' }); }
    state.mode = mode;
    state.started = false;
    clearMoves();
    updateRoomUI();
    if (mode === 'online') {
      placeholder(state.gameKey === 'jump' ? '联机多人跳棋' : '联机对弈',
        state.gameKey === 'jump' ? '点「联机」创建多人房间，邀请棋友同场跳棋'
          : '点「联机」创建房间，再把房间号或邀请链接发给棋友', '邀');
      updateState({ turn: 0, over: null, players: [], history: [] });
      updateChrome();
      if (compactMQ.matches) openDrawer('room');
    } else startGame();
  }));

  /* ── 操作按钮 ── */
  function renderSoundToggle() {
    const btn = $('btn-sound');
    if (!btn) return;
    btn.textContent = Sound.enabled ? '♪ 音效：开' : '♪ 音效：关（已静音）';
    btn.classList.toggle('active', !!Sound.enabled);
    btn.setAttribute('aria-pressed', Sound.enabled ? 'true' : 'false');
  }
  renderSoundToggle();
  $('btn-sound').addEventListener('click', () => {
    Sound.toggle();
    renderSoundToggle();
    toast(Sound.enabled ? '音效已开启' : '音效已关闭');
  });
  let maxMode = false, nativeFs = false, userMax = false, autoMax = false;
  function setMaximized(on, syncFullscreen = true) {
    maxMode = on;
    document.body.classList.toggle('board-max', on);
    $('btn-max').title = on ? '退出放大（Esc）' : '放大棋盘（Esc）';
    window.dispatchEvent(new Event('resize'));
    if (syncFullscreen) {
      if (on) {
        const el = document.documentElement;
        if (el.requestFullscreen) {
          try { const p = el.requestFullscreen(); if (p && p.then) p.then(() => { nativeFs = true; }).catch(() => { nativeFs = false; }); }
          catch (_) { nativeFs = false; }
        }
      } else if (document.fullscreenElement && document.exitFullscreen) {
        try { const p = document.exitFullscreen(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
      }
    }
  }
  function handleOrientation() {
    if (userMax) return;
    const should = compactMQ.matches && innerWidth > innerHeight && innerHeight < 560;
    if (should && !autoMax) { autoMax = true; setMaximized(true, false); }
    else if (!should && autoMax) { autoMax = false; setMaximized(false, false); }
  }
  window.addEventListener('resize', handleOrientation);
  $('btn-max').addEventListener('click', () => { userMax = true; autoMax = false; setMaximized(!maxMode); });
  $('btn-max-fab').addEventListener('click', () => { userMax = true; autoMax = false; setMaximized(!maxMode); });
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && nativeFs) { nativeFs = false; if (maxMode) setMaximized(false, false); }
  });
  $('btn-undo').addEventListener('click', () => {
    if (!state.game || state.mode === 'online') return toast('联机对弈暂不支持单方悔棋');
    if (state.game.undo()) { clearMoves(); updateState(state.game.getState()); }
  });
  $('btn-hint').addEventListener('click', () => {
    if (!state.game || state.mode === 'online') return toast('联机对弈不提供提示');
    const h = state.game.hint();
    if (h) toast('推荐：' + h);
  });
  $('btn-pass').addEventListener('click', () => {
    if (state.game && state.game.canInteract()) state.game.pass();
  });
  $('btn-finish').addEventListener('click', () => {
    if (!state.game) return;
    if (state.mode === 'online') Net.send({ type: 'relay', payload: { kind: 'finish' } });
    state.game.finish();
  });
  $('btn-resign').addEventListener('click', () => {
    if (!state.game || (state.game.getState && state.game.getState().over)) return;
    if (state.mode === 'online') Net.send({ type: 'relay', payload: { kind: 'resign', side: state.seat } });
    state.game.resign();
  });
  $('btn-restart').addEventListener('click', requestRestart);
  $('btn-result-rematch').addEventListener('click', requestRestart);
  $('btn-result-close').addEventListener('click', () => { $('result-overlay').hidden = true; });

  function resetLocalForOnline() { clearMoves(); $('result-overlay').hidden = true; startGame(); }
  function requestRestart() {
    if (state.mode === 'online' && state.room) {
      if (state.seat === 0) {
        const puzzle = state.gameKey === 'sudoku' && state.game ? state.game.getPuzzle() : null;
        Net.send({ type: 'rematch', payload: { difficulty: state.difficulty, goSize: state.goSize,
          playerCount: state.playerCount, jumpRule: state.jumpRule, puzzle } });
        resetLocalForOnline();
      } else {
        Net.send({ type: 'relay', payload: { kind: 'askRematch' } });
        toast('已请求房主重新开局');
      }
    } else { clearMoves(); startGame(); }
  }

  /* ── 服务器配置与房间 ── */
  const cfgInit = Platform.getServerConfig();
  $('input-server').value = cfgInit && Platform.serverSource() === 'manual'
    ? (cfgInit.secure ? 'https://' : 'http://') + cfgInit.host : '';
  $('btn-server-scan').addEventListener('click', async () => {
    if (Platform.serverSource() === 'manual' || Platform.serverSource() === 'query') {
      return toast('当前使用手动指定的地址；清空下方输入框并点「连接」后可恢复自动发现');
    }
    toast('正在扫描同一 Wi-Fi 下的棋友…');
    const found = await Net.rescan();
    updateChrome();
    const lobby = Platform.lobbyInfo();
    if (lobby && lobby.kind === 'self') toast('扫描完成：当前由本机担任大厅主机，等待好友打开游戏自动加入');
    else if (lobby && lobby.kind === 'peer') toast('已连接到附近设备「' + (lobby.name || '同一网络设备') + '」的大厅');
    else if (lobby && lobby.kind === 'desktop') toast('已连接电脑棋社：' + lobby.host);
    else if (found) toast('已发现局域网棋社：' + found.host);
    else toast('未发现其他设备，请确认双方在同一 Wi-Fi / 热点下并已打开游戏');
  });
  $('btn-server-save').addEventListener('click', () => {
    const raw = $('input-server').value.trim();
    if (!raw) {
      Platform.clearServer();
      $('input-server').value = '';
      Net.reconfigure();
      updateChrome();
      toast(Platform.isNative ? '已清除手动地址，正在自动寻找附近棋友…' : '已清除手动服务器地址');
      return;
    }
    const p = Platform.setServer(raw);
    if (!p) return toast('请输入有效的服务器地址，如 192.168.55.7:3000');
    $('input-server').value = (p.secure ? 'https://' : 'http://') + p.host;
    Net.reconfigure();
    updateChrome();
    toast('已切换到服务器：' + p.host);
  });
  $('input-name').value = state.name;
  function ensureName() {
    const typed = $('input-name').value.trim().slice(0, 12);
    state.name = typed || randomPlayerName(state.name);
    if (!typed) $('input-name').value = state.name;
    Platform.store.set('yiqi_name', state.name);
    return state.name;
  }
  $('input-name').addEventListener('change', () => { ensureName(); Net.send({ type: 'hello', name: state.name }); });
  $('btn-name-random').addEventListener('click', () => {
    $('input-name').value = randomPlayerName(state.name);
    ensureName();
    Net.send({ type: 'hello', name: state.name });
    if (state.game && state.mode === 'online' && state.game.setNames && state.seats) {
      state.seats[state.seat] = state.name;
      state.game.setNames(state.seats);
    }
    toast('昵称已更换为「' + state.name + '」');
  });

  /* ── 在线棋友与邀请 ── */
  function userListHtml(others) {
    if (!others.length) {
      const lobby = Platform.lobbyInfo();
      const empty = !Net.connected
        ? '正在寻找附近棋友…'
        : (Platform.isNative && lobby
          ? '暂未发现其他在线棋友 · 请确认好友也打开了「云屿弈趣」，且两台设备连接同一 Wi-Fi 或同一手机热点'
          : '暂未发现其他在线棋友');
      return '<div class="online-empty">' + empty + '</div>';
    }
    const gameName = meta().title;
    return others.map(u => {
      const busy = u.status !== 'idle';
      const label = u.status === 'playing' ? '对弈中' : (u.status === 'inviting' ? '邀请中' : '空闲 · 可邀请');
      return `<button class="online-item" data-uid="${u.id}" ${busy ? 'disabled' : ''}>
        <span class="avatar">${esc((u.name || '棋')[0])}</span>
        <span class="who"><b>${esc(u.name)}</b><small>${u.status === 'idle' ? '邀请对弈 ' + esc(gameName) : '当前忙碌'}</small></span>
        <span class="st${busy ? ' busy' : ''}">${label}</span>
      </button>`;
    }).join('');
  }
  function bindUserList(host) {
    host.querySelectorAll('.online-item:not(:disabled)').forEach(btn => {
      btn.onclick = () => { sendInvite(Number(btn.dataset.uid)); closeLobbyPop(); };
    });
  }
  function renderOnlineList() {
    const others = state.onlineUsers.filter(u => u.id !== Net.clientId);
    const html = userListHtml(others);
    const host = $('online-list');
    if (host) { host.innerHTML = html; bindUserList(host); }
    $('online-count').textContent = `${state.onlineUsers.length} 人在线`;
    /* 悬浮挂件：角标人数 + 弹出列表同步刷新 */
    const fab = $('lobby-fab');
    if (fab) {
      fab.hidden = !Net.connected;
      const badge = $('fab-badge');
      badge.hidden = !others.length;
      badge.textContent = String(others.length);
      fab.classList.toggle('has-invite', !!state.incomingInvite);
    }
    const popList = $('lobby-pop-list');
    if (popList && !$('lobby-pop').hidden) {
      popList.innerHTML = html;
      bindUserList(popList);
      $('lobby-pop-count').textContent = `${state.onlineUsers.length} 人在线`;
      $('lobby-pop-tip').hidden = !!others.length;
    }
  }
  /* 挂件弹出面板 */
  function toggleLobbyPop() {
    const pop = $('lobby-pop');
    if (pop.hidden) {
      pop.hidden = false;
      renderOnlineList();
      Platform.vibrate(10);
    } else closeLobbyPop();
  }
  function closeLobbyPop() { $('lobby-pop').hidden = true; }
  $('lobby-fab').addEventListener('click', e => { e.stopPropagation(); toggleLobbyPop(); });
  $('lobby-pop-close').addEventListener('click', closeLobbyPop);
  $('lobby-pop').addEventListener('click', e => e.stopPropagation());
  document.addEventListener('click', e => {
    const pop = $('lobby-pop');
    if (!pop.hidden && !pop.contains(e.target) && !$('lobby-fab').contains(e.target)) closeLobbyPop();
  });
  function sendInvite(to) {
    if (!Net.connected) return toast('服务未连接，请检查服务器地址');
    if (state.room) return toast('请先退出当前房间');
    if (state.outgoingInvite) return toast('已有待处理的邀请');
    ensureName();
    const who = (state.onlineUsers.find(u => u.id === to) || {}).name || '棋友';
    Net.send({ type: 'invite', to, game: state.gameKey, difficulty: state.difficulty,
      goSize: state.goSize, jumpRule: state.jumpRule, name: state.name });
    state.outgoingInvite = { to, toName: who };
    renderPendingInvite();
  }
  function renderPendingInvite() {
    const el = $('invite-pending');
    if (!el) return;
    el.hidden = !state.outgoingInvite;
    if (state.outgoingInvite) $('invite-pending-text').textContent = `已邀请 ${state.outgoingInvite.toName}，等待接受…`;
  }
  function showIncomingInvite(msg) {
    state.incomingInvite = msg;
    const title = GameRegistry.get(msg.game)?.title || '对弈';
    $('invite-detail').textContent = `${msg.fromName} 邀请你进行「${title}」两人对弈（难度 ${msg.difficulty || 1}）`;
    $('btn-invite-accept').hidden = !!state.room;
    $('invite-overlay').hidden = false;
    renderOnlineList();
    try { Sound.hint(); setTimeout(() => Sound.hint(), 350); } catch (_) {}
    Platform.vibrate([120, 80, 120]);
    toast(`${msg.fromName} 邀请你对弈「${title}」`);
  }
  function hideIncomingInvite() {
    state.incomingInvite = null;
    $('invite-overlay').hidden = true;
    renderOnlineList();
  }
  $('btn-invite-accept').onclick = () => {
    const inv = state.incomingInvite;
    if (!inv) return;
    hideIncomingInvite();
    ensureName();
    state.mode = 'online';
    Net.send({ type: 'invite_accept', id: inv.id });
  };
  $('btn-invite-decline').onclick = () => {
    const inv = state.incomingInvite;
    hideIncomingInvite();
    if (inv) Net.send({ type: 'invite_decline', id: inv.id });
  };
  $('btn-invite-cancel').onclick = () => {
    const inv = state.outgoingInvite;
    state.outgoingInvite = null;
    renderPendingInvite();
    if (inv && inv.id) Net.send({ type: 'invite_cancel', id: inv.id });
  };
  $('btn-create-room').addEventListener('click', () => {
    if (!Net.connected) return toast('服务未连接，请检查服务器地址');
    ensureName();
    state.mode = 'online'; state.started = false;
    updateChrome();
    Net.send({ type: 'create', game: state.gameKey, difficulty: state.difficulty,
      goSize: state.goSize, playerCount: state.playerCount, jumpRule: state.jumpRule, name: state.name });
  });
  $('btn-join-room').addEventListener('click', () => joinRoom($('input-room').value.trim()));
  $('input-room').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom($('input-room').value.trim()); });
  function joinRoom(code) {
    if (!Net.connected) return toast('服务未连接，请检查服务器地址');
    code = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) return toast('请输入 6 位房间号');
    ensureName();
    state.mode = 'online'; state.started = false;
    updateChrome();
    Net.send({ type: 'join', room: code, name: state.name });
    $('input-room').value = '';
  }
  $('btn-leave-room').addEventListener('click', () => {
    Net.send({ type: 'leave' });
    Object.assign(state, { room: null, seat: null, peerName: '', peerOnline: false, started: false });
    clearMoves();
    placeholder(state.gameKey === 'jump' ? '联机多人跳棋' : '联机对弈', '已退出房间，可重新创建或加入房间', '邀');
    updateRoomUI();
  });
  $('btn-copy-link').addEventListener('click', () => {
    const url = Platform.inviteUrl(state.room) || (Net.lanUrl() + '/?room=' + state.room);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => toast('邀请链接已复制：' + url), () => toast('请手动复制：' + url));
    } else toast('邀请链接：' + url);
  });

  function netStatusLabel(status, connected) {
    if (connected || status === 'online') return '联机在线';
    if (status === 'discovering') return '寻找棋友';
    if (status === 'connecting') return '连接大厅';
    if (status === 'unconfigured') return '未发现设备';
    return '重连中';
  }
  /* 顶栏状态胶囊：点击打开「联机」面板；放大态下先退出放大再打开 */
  $('net-chip').addEventListener('click', () => {
    if (maxMode) { userMax = true; autoMax = false; setMaximized(false, false); }
    openDrawer('room');
  });
  /* 大厅主机切换（旧主机离开/被更强候选替代）：若正在房间里，回到可重新邀请的状态 */
  Net.onHostChange(() => {
    const wasInRoom = !!state.room;
    state.outgoingInvite = null;
    renderPendingInvite();
    hideIncomingInvite();
    if (wasInRoom) {
      Object.assign(state, { room: null, seat: null, peerOnline: false, peerName: '', seats: [], started: false });
      clearMoves();
      if (state.mode === 'online') {
        placeholder(state.gameKey === 'jump' ? '联机多人跳棋' : '联机对弈', '大厅主机已更换，请从在线列表重新邀请好友', '邀');
      }
      updateRoomUI();
      toast('大厅主机已离开，已自动切换，请重新邀请好友');
    }
  });

  /* ── 网络消息 ── */
  Net.onStatus(status => {
    $('net-label').textContent = netStatusLabel(status, Net.connected);
    $('net-chip').title = '联机状态：' + netStatusLabel(status, Net.connected) + ' · 点击查看在线棋友';
    $('net-chip').className = 'net-chip ' + (status === 'online' ? 'online' : 'offline');
    if (status === 'online') {
      ensureName();
      Net.send({ type: 'hello', name: state.name });
      updateChrome();
      syncMchubBase();
    } else {
      state.onlineUsers = [];
      state.outgoingInvite = null;
      state.incomingInvite = null;
      renderOnlineList(); renderPendingInvite(); hideIncomingInvite();
      updateChrome();
    }
  });
  Net.onMessage(msg => {
    switch (msg.type) {
      case 'welcome':
        ensureName();
        Net.send({ type: 'hello', name: state.name });
        updateChrome();
        break;
      case 'hello':
        ensureName();
        break;
      case 'presence':
        state.onlineUsers = msg.users || [];
        renderOnlineList();
        break;
      case 'invite':
        showIncomingInvite(msg);
        break;
      case 'invite_sent':
        if (state.outgoingInvite && state.outgoingInvite.to === msg.to) {
          state.outgoingInvite.id = msg.id;
          state.outgoingInvite.toName = msg.toName || state.outgoingInvite.toName;
          renderPendingInvite();
        }
        break;
      case 'invite_declined':
        if (state.outgoingInvite && state.outgoingInvite.id === msg.id) {
          state.outgoingInvite = null; renderPendingInvite();
        }
        toast((msg.peerName || '棋友') + ' 婉拒了你的邀请');
        break;
      case 'invite_cancelled':
      case 'invite_expired':
        if (state.outgoingInvite && state.outgoingInvite.id === msg.id) {
          state.outgoingInvite = null; renderPendingInvite();
        }
        if (state.incomingInvite && state.incomingInvite.id === msg.id) hideIncomingInvite();
        toast(msg.type === 'invite_expired' ? '邀请已超时失效' : '对方已取消邀请');
        break;
      case 'peer_name':
        if (state.seats && state.seats[msg.seat] !== undefined) {
          state.seats[msg.seat] = msg.name;
          if (state.game && state.game.setNames) state.game.setNames(state.seats);
        }
        break;
      case 'created': {
        state.outgoingInvite = null; renderPendingInvite(); hideIncomingInvite();
        const viaInvite = !!msg.peerOnline;
        Object.assign(state, { room: msg.room, seat: msg.seat, peerOnline: viaInvite,
          peerName: msg.opponentName || '', started: false,
          gameKey: msg.game, difficulty: msg.difficulty, goSize: msg.goSize || state.goSize,
          playerCount: msg.playerCount || state.playerCount, jumpRule: msg.jumpRule || state.jumpRule,
          seats: msg.seats || [] });
        if (viaInvite) {
          clearMoves(); startGame();
          if (msg.game === 'sudoku' && state.game) {
            Net.send({ type: 'relay', payload: { kind: 'start', puzzle: state.game.getPuzzle() } });
          }
          toast(msg.opponentName + ' 已接受邀请，对局开始！');
        } else if (msg.game === 'jump' && state.playerCount > 2) startGame();
        else placeholder('等待棋友加入', `把房间号 ${msg.room} 或邀请链接发给棋友${state.playerCount > 2 ? '（' + state.playerCount + ' 人房）' : ''}`, '候');
        updateRoomUI();
        if (!viaInvite) toast('房间已创建：' + msg.room);
        break;
      }
      case 'joined':
        state.outgoingInvite = null; renderPendingInvite(); hideIncomingInvite();
        Object.assign(state, { room: msg.room, seat: msg.seat, peerOnline: true,
          peerName: msg.opponentName || '房主', gameKey: msg.game, difficulty: msg.difficulty,
          goSize: msg.goSize || state.goSize, playerCount: msg.playerCount || state.playerCount,
          jumpRule: msg.jumpRule || state.jumpRule, seats: msg.seats || [] });
        clearMoves();
        if (msg.game === 'jump' && state.playerCount > 2) {
          startGame();
          Net.send({ type: 'relay', payload: { kind: 'askState', from: msg.seat } });
        } else if (msg.game !== 'sudoku') startGame();
        else { state.started = false; placeholder('等待题目同步', '房主正在生成数独题目…', '待'); updateChrome(); }
        updateRoomUI();
        toast('已加入房间 ' + msg.room + '，对局开始！');
        break;
      case 'peer_joined':
        Object.assign(state, { peerOnline: true, peerName: msg.opponentName || '棋友',
          gameKey: msg.game, difficulty: msg.difficulty, goSize: msg.goSize || state.goSize,
          playerCount: msg.playerCount || state.playerCount, jumpRule: msg.jumpRule || state.jumpRule,
          seats: msg.seats || [] });
        if (msg.game === 'jump' && state.playerCount > 2) {
          if (state.game && state.game.setNames) state.game.setNames(state.seats);
          updateRoomUI();
          toast(state.peerName + ' 已入席，当前 ' + (state.seats || []).filter(Boolean).length + '/' + state.playerCount + ' 人');
        } else {
          clearMoves(); startGame();
          if (msg.game === 'sudoku' && state.game) {
            Net.send({ type: 'relay', payload: { kind: 'start', puzzle: state.game.getPuzzle() } });
          }
          updateRoomUI();
          toast(state.peerName + ' 已加入，对局开始！');
        }
        break;
      case 'peer_left':
        if (state.gameKey === 'jump' && state.playerCount > 2 && state.game && msg.seat !== undefined) {
          if (state.seats) state.seats[msg.seat] = '';
          state.game.setNames && state.game.setNames(state.seats);
          state.game.resign(msg.seat);
          updateRoomUI();
          toast('有棋友离开，该席位已退出对局');
        } else {
          Object.assign(state, { peerOnline: false, peerName: '', started: false });
          destroyGame();
          placeholder('对手已离开', '可等待对手重连，或退出房间重新开局', '散');
          updateRoomUI();
          toast('对手已离开房间');
        }
        break;
      case 'left':
        Object.assign(state, { room: null, seat: null, peerOnline: false, peerName: '', seats: [], started: false });
        updateRoomUI();
        break;
      case 'rematch': {
        const p = msg.payload || {};
        if (p.difficulty) state.difficulty = p.difficulty;
        if (p.goSize) state.goSize = p.goSize;
        if (p.playerCount || msg.playerCount) state.playerCount = p.playerCount || msg.playerCount;
        if (p.jumpRule) state.jumpRule = p.jumpRule;
        if (msg.seats) state.seats = msg.seats;
        if (state.mode === 'online') {
          state.started = false; state.pendingPuzzle = p.puzzle || null;
          clearMoves(); startGame(); updateRoomUI();
        }
        break;
      }
      case 'relay': {
        const p = msg.payload || {};
        if (!state.game) return;
        switch (p.kind) {
          case 'move':
            if (state.game.apply(p.move, true)) {
              addMoveChip({ notation: p.notation || describeMove(p.move), side: p.side !== undefined ? p.side : 1 - state.seat });
            }
            break;
          case 'resign': state.game.resign(p.side); break;
          case 'finish': state.game.finish(); break;
          case 'askState':
            if (state.seat === 0 && state.game.getSnapshot) {
              Net.send({ type: 'relay', payload: { kind: 'fullState', to: p.from,
                snapshot: state.game.getSnapshot(), seats: state.seats } });
            }
            break;
          case 'fullState':
            if (p.to === state.seat && state.game.loadSnapshot && state.game.loadSnapshot(p.snapshot)) {
              if (p.seats) { state.seats = p.seats; state.game.setNames && state.game.setNames(p.seats); }
              renderMovesFrom(state.game.getHistory()); updateRoomUI();
            }
            break;
          case 'settings':
            state.difficulty = p.difficulty;
            if (p.goSize) state.goSize = p.goSize;
            if (p.playerCount) state.playerCount = p.playerCount;
            if (p.jumpRule) state.jumpRule = p.jumpRule;
            resetLocalForOnline();
            break;
          case 'size':
            if (p.size) state.goSize = p.size;
            if (p.difficulty) state.difficulty = p.difficulty;
            resetLocalForOnline();
            toast('房主将棋盘切换为 ' + state.goSize + ' 路，双方重新开局');
            break;
          case 'rule':
            if (p.jumpRule) state.jumpRule = p.jumpRule;
            if (p.playerCount) state.playerCount = p.playerCount;
            if (p.difficulty) state.difficulty = p.difficulty;
            resetLocalForOnline();
            toast('房主将跳法切换为「' + (state.jumpRule === 'seesaw' ? '对称空跳' : '传统单跳') + '」，双方重新开局');
            break;
          case 'start':
            if (p.puzzle && state.game.loadState) {
              state.started = true;
              state.game.loadState({ puzzle: p.puzzle.puzzle, solution: p.puzzle.solution,
                values: p.puzzle.puzzle, rival: null, history: [], over: null });
              clearMoves(); updateRoomUI();
            } else state.pendingPuzzle = p.puzzle;
            break;
          case 'askRematch':
            if (state.seat === 0) {
              const puzzle = state.gameKey === 'sudoku' && state.game ? state.game.getPuzzle() : null;
              Net.send({ type: 'rematch', payload: { difficulty: state.difficulty, goSize: state.goSize,
                playerCount: state.playerCount, jumpRule: state.jumpRule, puzzle } });
              resetLocalForOnline();
            }
            break;
        }
        break;
      }
      case 'error': toast(msg.message || '操作失败'); break;
    }
  });
  if (Net.connected) { ensureName(); Net.send({ type: 'hello', name: state.name }); }

  function describeMove(move) {
    if (!move) return '落子';
    if (move.pass) return '虚手';
    if (move.r !== undefined) return `${move.r + 1}行${move.c + 1}列=${move.v}`;
    if (move.fx !== undefined) return `(${move.fx},${move.fy})→(${move.tx},${move.ty})`;
    if (move.from !== undefined) return '跳棋着法';
    const cols = state.gameKey === 'go' ? 'ABCDEFGHJKLMNOPQRST' : 'ABCDEFGHJKLMNOP';
    const lines = state.gameKey === 'go' ? state.goSize : 15;
    return cols[move.x] + (lines - move.y);
  }

  /* ── 启动 ── */
  function cmpVer(a, b) {
    const pa = String(a || '0').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    const pb = String(b || '0').replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }
  function applyVersionBadge(manifest) {
    const ver = String(Platform.appVersion()).replace(/^v/, '');
    $('app-version').textContent = ver;
    const badge = $('ver-badge');
    const hasNew = !!(manifest && manifest.version && cmpVer(manifest.version, ver) > 0);
    badge.textContent = hasNew ? `v${manifest.version} 可更新` : 'v' + ver;
    badge.classList.toggle('update', hasNew);
    badge.onclick = hasNew ? () => openDrawer('app') : null;
    badge.title = hasNew ? '发现新版本，点击前往下载安装' : '当前版本';
  }

  /* ── 新版本提醒横幅：发现可升级 → 顶部滑入，一键升级，下载进度实时可见 ── */
  const LS_UPD_DISMISS = 'yiqi_upd_dismissed';
  let updToastShownFor = '';
  function renderUpdateBanner(st, manifest) {
    const box = $('upd-banner');
    if (!box) return;
    const ver = manifest && manifest.version ? manifest.version : '';
    const newer = !!(ver && cmpVer(ver, Platform.appVersion()) > 0);
    const dismissed = Platform.store.get(LS_UPD_DISMISS, '');
    if (st && st.state === 'downloading') {
      box.hidden = false;
      $('ub-icon').textContent = '⇣';
      $('ub-title').textContent = `正在下载 v${ver} ${st.percent}%`;
      $('ub-note').textContent = st.message || '';
      $('ub-progress').hidden = false;
      $('ub-bar').style.width = (st.percent || 0) + '%';
      $('ub-action').hidden = true;
      $('ub-close').hidden = false;
    } else if (st && st.state === 'done') {
      box.hidden = false;
      $('ub-icon').textContent = '✓';
      $('ub-title').textContent = ver ? `v${ver} 下载完成` : '下载完成';
      $('ub-note').textContent = st.message || '安装包已就绪';
      $('ub-progress').hidden = true;
      $('ub-action').hidden = true;
      $('ub-close').hidden = false;
    } else if (newer && dismissed !== ver) {
      box.hidden = false;
      $('ub-icon').textContent = '⬆';
      $('ub-title').textContent = `发现新版本 v${ver}`;
      $('ub-note').textContent = (manifest.notes || '优化体验，建议升级').split('\n')[0];
      $('ub-progress').hidden = true;
      $('ub-action').hidden = false;
      $('ub-close').hidden = false;
      if (updToastShownFor !== ver) {
        updToastShownFor = ver;
        toast(`发现新版本 v${ver}，可一键升级`);
      }
    } else {
      box.hidden = true;
    }
  }
  $('ub-action').addEventListener('click', () => { if (window.Updater) Updater.download(); });
  $('ub-close').addEventListener('click', () => {
    $('upd-banner').hidden = true;
    const ver = window.Updater && Updater.latestVersion ? Updater.latestVersion() : '';
    if (ver) Platform.store.set(LS_UPD_DISMISS, ver);
  });

  /* 联机层发现棋社后，同一台电脑若开着云屿软件中心（8787），把它作为升级的首选更新源 */
  function lanMchubBase() {
    let host = '';
    try {
      const u = Net.status && Net.status.url;
      if (u) host = new URL(u.replace(/^ws/, 'http')).host;
    } catch (_) {}
    if (!host) { const cfg = Platform.getServerConfig(); if (cfg) host = cfg.host; }
    if (!host) return '';
    if (Platform.isNative && (/^localhost|^(127|0)\./.test(host))) return '';
    const ip = host.split(':')[0];
    return ip ? 'http://' + ip + ':8787' : '';
  }
  function syncMchubBase() {
    const base = lanMchubBase();
    if (base && window.Updater && Updater.setLanBase) Updater.setLanBase(base);
  }

  window.onUpdateStatus = (st, manifest) => { applyVersionBadge(manifest); renderUpdateBanner(st, manifest); };
  applyVersionBadge(null);
  syncMchubBase();
  Platform.refreshVersion().then(changed => {
    if (!changed) return;
    applyVersionBadge(null);
    if (window.Updater && Updater.refresh) Updater.refresh();
  });
  applyDrawerTabs();
  updateChrome();
  startGame();
  handleOrientation();
  const params = Platform.query;
  if (params.get('max') === '1') setMaximized(true, false);
  const urlRoom = params.get('room');
  if (urlRoom) {
    const tryJoin = () => Net.connected ? joinRoom(urlRoom) : setTimeout(tryJoin, 300);
    tryJoin();
  }
  if (window.Updater) Updater.init();
})();
