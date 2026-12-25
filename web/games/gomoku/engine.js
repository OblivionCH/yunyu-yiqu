/* 五子棋 · 15×15 · 三档 AI（棋型评估 + 多层威胁搜索） */
(function (global) {
  const N = 15;
  const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const COLS = 'ABCDEFGHJKLMNOP';
  const inBoard = (x, y) => x >= 0 && y >= 0 && x < N && y < N;
  const coords = (x, y) => COLS[x] + (N - y);
  const makeBoard = () => Array.from({ length: N }, () => new Uint8Array(N));

  function lineScore(board, x, y, who) {
    let total = 0;
    for (const [dx, dy] of DIRS) {
      let line = '';
      for (let k = -4; k <= 4; k++) {
        const nx = x + dx * k, ny = y + dy * k;
        line += !inBoard(nx, ny) ? '2' : String(board[ny][nx]);
      }
      let best = 0;
      for (let s = 0; s <= 4; s++) { // 长度 5 窗口，均包含中心
        let mine = 0, opp = 0;
        for (const ch of line.slice(s, s + 5)) {
          if (ch === String(who)) mine++; else if (ch !== '0') opp++;
        }
        if (opp === 0) best = Math.max(best, [0, 8, 180, 3200, 60000, 50000000][mine]);
      }
      for (let s = 0; s <= 3; s++) { // 长度 6 窗口：活四 / 活三
        const w = line.slice(s, s + 6);
        if (w[0] !== '0' || w[5] !== '0') continue;
        let mine = 0, opp = 0;
        for (const ch of w.slice(1, 5)) {
          if (ch === String(who)) mine++; else if (ch !== '0') opp++;
        }
        if (opp === 0 && mine === 4) best = Math.max(best, 900000);
        if (opp === 0 && mine === 3) best = Math.max(best, 14000);
      }
      total += best;
    }
    return total;
  }

  function candidates(board, radius) {
    const set = new Set();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (!board[y][x]) continue;
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        const nx = x + dx, ny = y + dy;
        if (inBoard(nx, ny) && !board[ny][nx]) set.add(ny * N + nx);
      }
    }
    if (!set.size) set.add(7 * N + 7);
    return Array.from(set).map(k => [k % N, Math.floor(k / N)]);
  }

  function sortedMoves(board, who, limit, radius) {
    const opp = 3 - who;
    const arr = candidates(board, radius || 2).map(([x, y]) => {
      const atk = lineScore(board, x, y, who);
      const def = lineScore(board, x, y, opp);
      return { x, y, atk, def, s: atk * 1.06 + def };
    });
    arr.sort((a, b) => b.s - a.s);
    return limit ? arr.slice(0, limit) : arr;
  }

  function chooseAI(board, aiWho, difficulty) {
    const opp = 3 - aiWho;
    const top = sortedMoves(board, aiWho, difficulty === 3 ? 10 : 8, 2);
    if (!top.length) return null;
    if (difficulty === 1) {
      const pool = top.slice(0, top[0].s > 500000 ? 1 : 4);
      return pool[Math.floor(Math.random() * pool.length)];
    }
    const winNow = top.find(m => m.atk >= 50000000);
    if (winNow) return winNow;
    const blockNow = top.find(m => m.def >= 50000000);
    if (blockNow) return blockNow;

    let best = null;
    for (const mv of top) {
      board[mv.y][mv.x] = aiWho;
      const oppMoves = sortedMoves(board, opp, difficulty === 3 ? 8 : 6, 2);
      let value;
      if (difficulty === 2) {
        value = mv.atk * 1.15 + mv.def * 0.9 - (oppMoves[0] ? oppMoves[0].s * 0.95 : 0);
      } else {
        let worst = -Infinity;
        for (const om of oppMoves.slice(0, 5)) {
          board[om.y][om.x] = opp;
          const reply = sortedMoves(board, aiWho, 4, 2)[0];
          const score = om.atk * 1.2 + om.def - (reply ? reply.s * 0.85 : 0);
          if (score > worst) worst = score;
          board[om.y][om.x] = 0;
        }
        value = mv.atk * 1.12 + mv.def * 0.95 - worst * 0.8;
      }
      board[mv.y][mv.x] = 0;
      if (!best || value > best.value) best = { x: mv.x, y: mv.y, value };
    }
    return best;
  }

  function winLine(board, x, y, who) {
    for (const [dx, dy] of DIRS) {
      const pts = [[x, y]];
      for (const sign of [1, -1]) {
        let k = 1;
        while (true) {
          const nx = x + dx * k * sign, ny = y + dy * k * sign;
          if (inBoard(nx, ny) && board[ny][nx] === who) { pts.push([nx, ny]); k++; }
          else break;
        }
      }
      if (pts.length >= 5) {
        pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        return [pts[0], pts[pts.length - 1]];
      }
    }
    return null;
  }

  function create(opts) {
    const { container, mode, seat, difficulty } = opts;
    let diff = difficulty || 1;
    let board = makeBoard(), turn = 0, history = [], over = null, line = null, last = null;
    let hintPoint = null, aiTimer = null, destroyed = false;

    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    let size = 500;

    const pad = () => size * 0.055;
    const step = () => (size - pad() * 2) / (N - 1);
    const px = x => pad() + x * step();

    function drawStone(cx, cy, who, isLast) {
      const r = step() * 0.44;
      ctx.save();
      ctx.shadowColor = 'rgba(60,40,18,.35)'; ctx.shadowBlur = r * .32; ctx.shadowOffsetY = r * .14;
      const g = ctx.createRadialGradient(cx - r * .3, cy - r * .35, r * .1, cx, cy, r);
      if (who === 1) { g.addColorStop(0, '#5a625d'); g.addColorStop(.55, '#2a322e'); g.addColorStop(1, '#101613'); }
      else { g.addColorStop(0, '#ffffff'); g.addColorStop(.7, '#f2eadb'); g.addColorStop(1, '#cabfae'); }
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      if (isLast) { ctx.fillStyle = who === 1 ? '#e35d4b' : '#b84434'; ctx.beginPath(); ctx.arc(cx, cy, r * .24, 0, Math.PI * 2); ctx.fill(); }
    }

    function draw() {
      ctx.clearRect(0, 0, size, size);
      const bg = ctx.createLinearGradient(0, 0, size, size);
      bg.addColorStop(0, '#f0d09c'); bg.addColorStop(1, '#dfb477');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(150,100,45,.055)'; ctx.lineWidth = 1;
      for (let i = 0; i < size; i += 7) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i + 3); ctx.stroke(); }
      ctx.strokeStyle = '#7b5a34'; ctx.lineWidth = Math.max(1, size / 480);
      for (let i = 0; i < N; i++) {
        ctx.beginPath(); ctx.moveTo(px(0), px(i)); ctx.lineTo(px(N - 1), px(i)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(px(i), px(0)); ctx.lineTo(px(i), px(N - 1)); ctx.stroke();
      }
      ctx.fillStyle = '#6a4b29';
      [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]].forEach(([x, y]) => {
        ctx.beginPath(); ctx.arc(px(x), px(y), Math.max(2.5, step() * .1), 0, Math.PI * 2); ctx.fill();
      });
      ctx.fillStyle = 'rgba(100,70,36,.55)';
      ctx.font = Math.max(8, size / 58) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < N; i++) {
        ctx.fillText(COLS[i], px(i), pad() * .42);
        ctx.fillText(String(N - i), pad() * .42, px(i));
      }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++)
        if (board[y][x]) drawStone(px(x), px(y), board[y][x], !!(last && last.x === x && last.y === y));
      if (hintPoint && !board[hintPoint.y][hintPoint.x]) {
        const cx = px(hintPoint.x), cy = px(hintPoint.y), r = step() * .44;
        ctx.save(); ctx.strokeStyle = '#2e6b56'; ctx.lineWidth = Math.max(2, step() * .09);
        ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
      if (line) {
        ctx.strokeStyle = 'rgba(224,72,50,.85)'; ctx.lineWidth = Math.max(2, step() * .1); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(px(line[0][0]), px(line[0][1])); ctx.lineTo(px(line[1][0]), px(line[1][1])); ctx.stroke();
      }
    }

    function resize() {
      const availW = container.clientWidth || 460;
      const availH = container.clientHeight || availW;
      size = Math.max(180, Math.floor(Math.min(availW, availH)));
      canvas.style.width = size + 'px';
      canvas.style.height = size + 'px';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(size * dpr); canvas.height = Math.round(size * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
    }
    const ro = new ResizeObserver(resize); ro.observe(container); resize();

    const getHistory = () => history.map(m => coords(m.x, m.y));
    const localSide = () => mode === 'ai' ? 0 : (mode === 'local' ? turn : (seat === 0 ? 0 : 1));

    function notifyState() {
      opts.onState && opts.onState({ turn, over, sideNames: ['黑', '白'], history: getHistory() });
    }
    function finish(result, reason) {
      if (over) return;
      over = result;
      Sound[result.winner === localSide() ? 'win' : 'lose']();
      opts.onOver && opts.onOver({ ...result, reason });
      notifyState();
    }
    function place(x, y, who, emit) {
      if (over || !inBoard(x, y) || board[y][x]) return false;
      board[y][x] = who; last = { x, y }; hintPoint = null;
      history.push({ x, y, who }); Sound.stone();
      const wl = winLine(board, x, y, who);
      if (wl) { line = wl; draw(); finish({ winner: who === 1 ? 0 : 1, text: (who === 1 ? '黑方' : '白方') + '五子连珠' }, '连成五子'); }
      else if (history.length === N * N) { draw(); finish({ winner: -1, text: '和棋' }, '棋盘已满'); }
      else { turn = who === 1 ? 1 : 0; draw(); notifyState(); }
      if (emit) opts.onMove && opts.onMove({ x, y }, { notation: coords(x, y), side: who === 1 ? 0 : 1 });
      return true;
    }
    function canInteract() {
      if (over) return false;
      if (mode === 'online') return turn === localSide();
      if (mode === 'ai') return turn === 0;
      return true;
    }
    function runAI() {
      if (destroyed || mode !== 'ai' || over || turn !== 1) return;
      aiTimer = setTimeout(() => {
        if (destroyed || over || turn !== 1) return;
        const mv = chooseAI(board, 2, diff);
        if (mv) place(mv.x, mv.y, 2, true);
      }, 160 + Math.random() * 120);
    }

    canvas.addEventListener('click', ev => {
      if (!canInteract()) return;
      const r = canvas.getBoundingClientRect();
      const x = Math.round(((ev.clientX - r.left) * (size / r.width) - pad()) / step());
      const y = Math.round(((ev.clientY - r.top) * (size / r.height) - pad()) / step());
      if (!inBoard(x, y)) return;
      const who = localSide() === 0 ? 1 : 2;
      if (place(x, y, who, true) && mode === 'ai') runAI();
    });

    function reset(newDiff) {
      if (aiTimer) clearTimeout(aiTimer);
      if (newDiff) diff = newDiff;
      board = makeBoard(); turn = 0; history = []; over = null; line = null; last = null; hintPoint = null;
      draw(); notifyState();
      if (mode === 'ai') runAI();
    }

    notifyState();
    return {
      apply(move, remote) {
        const who = turn === 0 ? 1 : 2;
        const ok = place(move.x, move.y, who, !remote);
        if (ok && mode === 'ai' && !remote) runAI();
        return ok;
      },
      canInteract, ai: runAI,
      undo() {
        if (over || (mode === 'ai' && turn === 0 && history.length < 2)) return false;
        const steps = mode === 'ai' ? 2 : 1;
        for (let i = 0; i < steps && history.length; i++) {
          const m = history.pop(); board[m.y][m.x] = 0;
          turn = m.who === 1 ? 1 : 0;
          last = history.length ? history[history.length - 1] : null;
        }
        line = null; hintPoint = null; draw(); notifyState(); return true;
      },
      hint() {
        if (over) return null;
        const mv = chooseAI(board, localSide() === 0 ? 1 : 2, 3);
        if (!mv) return null;
        hintPoint = { x: mv.x, y: mv.y }; draw(); Sound.hint();
        return coords(mv.x, mv.y);
      },
      resign() { if (!over) finish({ winner: 1 - localSide(), text: '对手认输' }, '认输'); },
      getHistory,
      getState: () => ({ board: board.map(r => Array.from(r)), turn, history, over, last }),
      loadState(s) {
        if (!s || !s.board) return;
        board = s.board.map(r => Uint8Array.from(r)); turn = s.turn;
        history = s.history || []; over = s.over || null; last = s.last || null;
        draw(); notifyState();
      },
      setDifficulty(d) { diff = d; },
      reset,
      destroy() { destroyed = true; if (aiTimer) clearTimeout(aiTimer); ro.disconnect(); canvas.remove(); }
    };
  }

  global.Games = global.Games || {};
  global.Games.gomoku = create;
})(window);
