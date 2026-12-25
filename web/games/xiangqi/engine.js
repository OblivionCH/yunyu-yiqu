/* 中国象棋 · 完整规则（将帅照面 / 蹩马腿 / 塞象眼 / 困毙） · 三档 alpha-beta AI */
(function (global) {
  const W = 9, H = 10;
  const RED = 0, BLACK = 1; // 0 红先, 1 黑
  const NAME = {
    K: '帥', A: '仕', B: '相', N: '傌', R: '俥', C: '炮', P: '兵',
    k: '將', a: '士', b: '象', n: '馬', r: '車', c: '砲', p: '卒'
  };
  const CN_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const VALUE = { K: 10000, A: 220, B: 200, N: 420, R: 920, C: 460, P: 100 };
  const PIECE_POS = {
    P: [[0,0],[30,0],[35,0],[40,0],[45,0],[40,0],[35,0],[30,0],[0,0],
        [0,0],[40,0],[50,0],[55,0],[60,0],[55,0],[50,0],[40,0],[0,0],
        [0,0],[45,0],[55,0],[65,0],[70,0],[65,0],[55,0],[45,0],[0,0],
        [0,0],[60,0],[75,0],[85,0],[90,0],[85,0],[75,0],[60,0],[0,0],
        [0,0],[70,0],[90,0],[100,0],[110,0],[100,0],[90,0],[70,0],[0,0]],
    N: [[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],
        [0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],
        [0,0],[0,10],[10,15],[15,20],[15,20],[15,20],[10,15],[0,10],[0,0],
        [0,0],[0,10],[15,20],[25,25],[25,30],[25,25],[15,20],[0,10],[0,0],
        [0,0],[5,10],[20,20],[30,25],[30,30],[30,25],[20,20],[5,10],[0,0]]
  };

  const initial = () => {
    const b = Array.from({ length: H }, () => new Array(W).fill(''));
    const back = 'rnbakabnr';
    for (let x = 0; x < W; x++) { b[0][x] = back[x]; b[9][x] = back[x].toUpperCase(); }
    b[2][1] = 'c'; b[2][7] = 'c'; b[7][1] = 'C'; b[7][7] = 'C';
    for (const x of [0, 2, 4, 6, 8]) { b[3][x] = 'p'; b[6][x] = 'P'; }
    return b;
  };
  const sideOf = ch => ch ? (ch === ch.toUpperCase() ? RED : BLACK) : -1;
  const inBoard = (x, y) => x >= 0 && x < W && y >= 0 && y < H;
  const inPalace = (x, y, side) => x >= 3 && x <= 5 && (side === RED ? (y >= 7 && y <= 9) : (y >= 0 && y <= 2));
  const clone = b => b.map(r => r.slice());

  function findKing(b, side) {
    const k = side === RED ? 'K' : 'k';
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (b[y][x] === k) return [x, y];
    return null;
  }

  function pseudoMoves(b, x, y) {
    const ch = b[y][x];
    if (!ch) return [];
    const side = sideOf(ch), type = ch.toUpperCase();
    const res = [];
    const add = (nx, ny) => {
      if (!inBoard(nx, ny)) return;
      if (!b[ny][nx] || sideOf(b[ny][nx]) !== side) res.push([nx, ny]);
    };
    const slide = (dirs, max) => {
      for (const [dx, dy] of dirs) {
        for (let step = 1; step <= max; step++) {
          const nx = x + dx * step, ny = y + dy * step;
          if (!inBoard(nx, ny)) break;
          if (!b[ny][nx]) res.push([nx, ny]);
          else { if (sideOf(b[ny][nx]) !== side) res.push([nx, ny]); break; }
        }
      }
    };
    switch (type) {
      case 'K':
      case 'A': {
        const steps = type === 'K' ? [[1,0],[-1,0],[0,1],[0,-1]] : [[1,1],[1,-1],[-1,1],[-1,-1]];
        for (const [dx, dy] of steps) {
          const nx = x + dx, ny = y + dy;
          if (inPalace(nx, ny, side) && (!b[ny][nx] || sideOf(b[ny][nx]) !== side)) res.push([nx, ny]);
        }
        break;
      }
      case 'B': {
        for (const [dx, dy] of [[2,2],[2,-2],[-2,2],[-2,-2]]) {
          const nx = x + dx, ny = y + dy;
          if (!inBoard(nx, ny)) continue;
          if (side === RED && ny < 5) continue;
          if (side === BLACK && ny > 4) continue;
          if (b[y + dy / 2][x + dx / 2]) continue; // 塞象眼
          if (!b[ny][nx] || sideOf(b[ny][nx]) !== side) res.push([nx, ny]);
        }
        break;
      }
      case 'N': {
        const jumps = [
          [2,1,1,0],[2,-1,1,0],[-2,1,-1,0],[-2,-1,-1,0],
          [1,2,0,1],[-1,2,0,1],[1,-2,0,-1],[-1,-2,0,-1]
        ];
        for (const [dx, dy, lx, ly] of jumps) {
          const nx = x + dx, ny = y + dy;
          if (!inBoard(nx, ny) || b[y + ly][x + lx]) continue; // 蹩马腿
          if (!b[ny][nx] || sideOf(b[ny][nx]) !== side) res.push([nx, ny]);
        }
        break;
      }
      case 'R': slide([[1,0],[-1,0],[0,1],[0,-1]], 9); break;
      case 'C': {
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          let jumped = false;
          for (let step = 1; step < 10; step++) {
            const nx = x + dx * step, ny = y + dy * step;
            if (!inBoard(nx, ny)) break;
            if (!jumped) {
              if (!b[ny][nx]) res.push([nx, ny]);
              else jumped = true;
            } else if (b[ny][nx]) {
              if (sideOf(b[ny][nx]) !== side) res.push([nx, ny]);
              break;
            }
          }
        }
        break;
      }
      case 'P': {
        const fwd = side === RED ? -1 : 1;
        const crossed = side === RED ? y <= 4 : y >= 5;
        add(x, y + fwd);
        if (crossed) { add(x + 1, y); add(x - 1, y); }
        break;
      }
    }
    return res;
  }

  function inCheck(b, side) {
    const king = findKing(b, side);
    if (!king) return true;
    const [kx, ky] = king;
    const enemy = 1 - side;
    // 1. 将帅照面
    for (const dir of [-1, 1]) {
      let y = ky + dir, blocked = false;
      while (inBoard(kx, y)) {
        if (b[y][kx]) {
          if (!blocked && b[y][kx] === (side === RED ? 'k' : 'K')) return true;
          blocked = true; break;
        }
        y += dir;
      }
    }
    // 2. 车 / 炮
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      let x = kx + dx, y = ky + dy, screen = false;
      while (inBoard(x, y)) {
        const ch = b[y][x];
        if (ch) {
          if (!screen) {
            if (sideOf(ch) === enemy && ch.toUpperCase() === 'R') return true;
            screen = true;
          } else {
            if (sideOf(ch) === enemy && ch.toUpperCase() === 'C') return true;
            break;
          }
        }
        x += dx; y += dy;
      }
    }
    // 3. 马（带蹩腿）
    const horseChecks = [
      [2,1,1,0],[2,-1,1,0],[-2,1,-1,0],[-2,-1,-1,0],
      [1,2,0,1],[-1,2,0,1],[1,-2,0,-1],[-1,-2,0,-1]
    ];
    for (const [dx, dy, lx, ly] of horseChecks) {
      const nx = kx - dx, ny = ky - dy; // 对方马所在
      if (!inBoard(nx, ny)) continue;
      if (b[ny][nx] !== (enemy === RED ? 'N' : 'n')) continue;
      if (b[ny + ly][nx + lx]) continue; // 马腿在对方马与将之间
      return true;
    }
    // 4. 兵 / 卒
    const pawn = enemy === RED ? 'P' : 'p';
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      if (inBoard(kx + dx, ky + dy) && b[ky + dy][kx + dx] === pawn) return true;
    }
    return false;
  }

  function legalMoves(b, side) {
    const res = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = b[y][x];
      if (!ch || sideOf(ch) !== side) continue;
      for (const [nx, ny] of pseudoMoves(b, x, y)) {
        const captured = b[ny][nx];
        b[ny][nx] = ch; b[y][x] = '';
        const ok = !inCheck(b, side);
        b[y][x] = ch; b[ny][nx] = captured;
        if (ok) res.push({ fx: x, fy: y, tx: nx, ty: ny, cap: captured });
      }
    }
    return res;
  }

  function evaluate(b, forSide) {
    let score = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = b[y][x];
      if (!ch) continue;
      const side = sideOf(ch), type = ch.toUpperCase();
      let v = VALUE[type] || 0;
      if (type === 'P') {
        const crossed = side === RED ? y <= 4 : y >= 5;
        v += crossed ? 90 : 0;
        v += side === RED ? (6 - y) * 6 : (y - 3) * 6;
      } else if (PIECE_POS[type]) {
        const py = side === RED ? y : 9 - y;
        v += PIECE_POS[type][py] ? PIECE_POS[type][py][x] : 0;
      }
      score += side === RED ? v : -v;
    }
    return forSide === RED ? score : -score;
  }

  function search(b, side, depth, alpha, beta, ply, budget) {
    budget.nodes++;
    if (budget.nodes > budget.limit || depth <= 0) return evaluate(b, side);
    const moves = legalMoves(b, side);
    if (!moves.length) return -90000 + ply; // 将死 / 困毙
    moves.sort((a, c) => (VALUE[c.cap && c.cap.toUpperCase()] || 0) - (VALUE[a.cap && a.cap.toUpperCase()] || 0));
    // 以当前搜索方 side 视角做 negamax 最大化
    let best = -Infinity;
    for (const m of moves.slice(0, budget.nodes > budget.limit * 0.7 ? 10 : 28)) {
      const ch = b[m.fy][m.fx];
      b[m.ty][m.tx] = ch; b[m.fy][m.fx] = '';
      const val = search(b, 1 - side, depth - 1, -beta, -alpha, ply + 1, budget);
      b[m.fy][m.fx] = ch; b[m.ty][m.tx] = m.cap;
      const neg = -val;
      if (neg > best) best = neg;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
      if (budget.nodes > budget.limit) break;
    }
    return best === -Infinity ? evaluate(b, side) : best;
  }

  function chooseAI(b, aiSide, difficulty) {
    const moves = legalMoves(b, aiSide);
    if (!moves.length) return null;
    moves.sort((a, c) => (VALUE[c.cap && c.cap.toUpperCase()] || 0) - (VALUE[a.cap && a.cap.toUpperCase()] || 0));
    if (difficulty === 1) {
      const pool = moves.slice(0, Math.min(8, moves.length));
      return pool[Math.floor(Math.random() * pool.length)];
    }
    const depth = difficulty === 2 ? 2 : 3;
    const limit = difficulty === 2 ? 6000 : 22000;
    const budget = { nodes: 0, limit };
    let bestMove = moves[0], bestVal = -Infinity;
    let alpha = -Infinity;
    const top = moves.slice(0, difficulty === 3 ? 34 : 28);
    for (const m of top) {
      const ch = b[m.fy][m.fx];
      b[m.ty][m.tx] = ch; b[m.fy][m.fx] = '';
      const val = -search(b, 1 - aiSide, depth - 1, -Infinity, -alpha, 1, budget);
      b[m.fy][m.fx] = ch; b[m.ty][m.tx] = m.cap;
      if (val > bestVal) { bestVal = val; bestMove = m; }
      if (val > alpha) alpha = val;
      if (budget.nodes >= budget.limit) break;
    }
    return bestMove;
  }

  function notation(b, m) {
    const ch = b[m.fy][m.fx];
    const side = sideOf(ch), type = ch.toUpperCase();
    const col = x => side === RED ? CN_NUM[9 - x] : String(x + 1);
    const word = { K: '帥', A: '仕', B: '相', N: '馬', R: '車', C: '炮', P: '兵',
                   k: '將', a: '士', b: '象', n: '馬', r: '車', c: '砲', p: '卒' }[ch];
    const dir = m.ty === m.fy ? '平' : ((side === RED ? m.ty < m.fy : m.ty > m.fy) ? '进' : '退');
    const target = (dir === '平' || type === 'R' || type === 'C' || type === 'P' || type === 'K') ? col(m.tx) : col(m.tx);
    return word + col(m.fx) + dir + target;
  }

  function create(opts) {
    const { container, mode, seat, difficulty } = opts;
    let diff = difficulty || 1;
    let board = initial(), turn = RED, history = [], over = null, aiTimer = null, destroyed = false;
    let selected = null, legalCache = [], lastMove = null, hint = null;

    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const PAD_R = 0.62; // 边距 = 0.62 个格距（更贴边、棋子更大）；宽高比 (8+1.24):(9+1.24) = 231:256
    let cell = 40, canvasW = 500, canvasH = 550;
    const pad = () => cell * PAD_R;
    // 联机执黑时上下翻转棋盘，使本方（下棋方）始终在下方、向上行棋
    const flipped = () => mode === 'online' && seat !== 0;
    const gx = x => pad() + (flipped() ? W - 1 - x : x) * cell;
    const gy = y => pad() + (flipped() ? H - 1 - y : y) * cell;

    const localSide = () => mode === 'ai' ? RED : (mode === 'local' ? turn : (seat === 0 ? RED : BLACK));

    function draw() {
      ctx.clearRect(0, 0, canvasW, canvasH);
      const bg = ctx.createLinearGradient(0, 0, canvasW, canvasH);
      bg.addColorStop(0, '#f0d09c'); bg.addColorStop(1, '#dfb477');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, canvasW, canvasH);
      ctx.strokeStyle = 'rgba(150,100,45,.05)'; ctx.lineWidth = 1;
      for (let i = 0; i < canvasH; i += 8) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(canvasW, i + 4); ctx.stroke(); }

      ctx.strokeStyle = '#6c4a26'; ctx.lineWidth = Math.max(1, cell * 0.025);
      for (let x = 0; x < W; x++) {
        ctx.beginPath(); ctx.moveTo(gx(x), gy(0));
        ctx.lineTo(gx(x), x === 0 || x === W - 1 ? gy(9) : gy(4)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(gx(x), gy(5));
        ctx.lineTo(gx(x), gy(9)); ctx.stroke();
      }
      for (let y = 0; y < H; y++) { ctx.beginPath(); ctx.moveTo(gx(0), gy(y)); ctx.lineTo(gx(W - 1), gy(y)); ctx.stroke(); }
      ctx.strokeRect(gx(0), gy(0), gx(W - 1) - gx(0), gy(9) - gy(0));
      // 九宫
      for (const [y0, y1] of [[0, 2], [7, 9]]) {
        ctx.beginPath(); ctx.moveTo(gx(3), gy(y0)); ctx.lineTo(gx(5), gy(y1));
        ctx.moveTo(gx(5), gy(y0)); ctx.lineTo(gx(3), gy(y1)); ctx.stroke();
      }
      // 河界
      ctx.fillStyle = 'rgba(108,74,38,.72)';
      ctx.font = `bold ${Math.max(11, cell * 0.55)}px "Songti SC","STSong",serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('楚  河', gx(2), (gy(4) + gy(5)) / 2);
      ctx.fillText('漢  界', gx(6), (gy(4) + gy(5)) / 2);
      // 兵/炮 定位十字
      const marks = [];
      for (const x of [1, 7]) { marks.push([x, 2], [x, 7]); }
      for (const x of [0, 2, 4, 6, 8]) { marks.push([x, 3], [x, 6]); }
      ctx.strokeStyle = 'rgba(108,74,38,.5)'; ctx.lineWidth = Math.max(1, cell * 0.02);
      const m = cell * 0.11;
      for (const [x, y] of marks) {
        const cx = gx(x), cy = gy(y);
        if ((x === 0 || x === 8) && (y === 3 || y === 6)) continue;
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          const dx = sx * cell * 0.42, dy = sy * cell * 0.42;
          if (sx === -1 || sy === -1) {
            ctx.beginPath();
            ctx.moveTo(cx + dx, cy + dy); ctx.lineTo(cx + dx - sx * m, cy + dy);
            ctx.moveTo(cx + dx, cy + dy); ctx.lineTo(cx + dx, cy + dy - sy * m);
            ctx.stroke();
          }
        }
      }
      // 上一手提示
      if (lastMove) {
        ctx.strokeStyle = 'rgba(46,107,86,.65)'; ctx.lineWidth = Math.max(1.5, cell * 0.04);
        ctx.strokeRect(gx(lastMove.fx) - cell * .46, gy(lastMove.fy) - cell * .46, cell * .92, cell * .92);
      }
      // 选中与可走位置
      if (selected) {
        ctx.fillStyle = 'rgba(46,107,86,.18)';
        ctx.beginPath(); ctx.arc(gx(selected[0]), gy(selected[1]), cell * .48, 0, Math.PI * 2); ctx.fill();
        for (const mv of legalCache) {
          const cx = gx(mv.tx), cy = gy(mv.ty);
          if (board[mv.ty][mv.tx]) {
            ctx.strokeStyle = '#b84434'; ctx.lineWidth = Math.max(2, cell * 0.05);
            ctx.beginPath(); ctx.arc(cx, cy, cell * .47, 0, Math.PI * 2); ctx.stroke();
          } else {
            ctx.fillStyle = 'rgba(46,107,86,.55)';
            ctx.beginPath(); ctx.arc(cx, cy, cell * .13, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
      if (hint) {
        ctx.strokeStyle = '#b84434'; ctx.lineWidth = Math.max(2, cell * 0.055); ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.arc(gx(hint.fx), gy(hint.fy), cell * .47, 0, Math.PI * 2);
        ctx.moveTo(gx(hint.tx), gy(hint.ty) - cell * .47);
        ctx.arc(gx(hint.tx), gy(hint.ty), cell * .47, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      // 棋子（直径 ≈ 0.94 格距，相邻棋子几乎相切；字径约为棋子直径的 2/3）
      const r = cell * 0.47;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const piece = board[y][x];
        if (!piece) continue;
        const red = sideOf(piece) === RED;
        const cx = gx(x), cy = gy(y);
        ctx.save();
        ctx.shadowColor = 'rgba(55,35,15,.3)'; ctx.shadowBlur = r * .3; ctx.shadowOffsetY = r * .12;
        const g = ctx.createRadialGradient(cx - r * .3, cy - r * .35, r * .1, cx, cy, r);
        g.addColorStop(0, '#fffdf6'); g.addColorStop(.75, '#efe1c4'); g.addColorStop(1, '#cfb68d');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        ctx.strokeStyle = red ? '#b84434' : '#2c3530'; ctx.lineWidth = Math.max(1.2, cell * 0.03);
        ctx.beginPath(); ctx.arc(cx, cy, r * .86, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = red ? '#b84434' : '#25302b';
        ctx.font = `bold ${Math.max(12, r * 1.36)}px "Songti SC","STSong","SimSun",serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(NAME[piece], cx, cy + r * .05);
      }
    }

    function resize() {
      const availW = container.clientWidth || 460;
      const availH = container.clientHeight || availW * 53 / 48;
      cell = Math.max(20, Math.min(availW / ((W - 1) + PAD_R * 2), availH / ((H - 1) + PAD_R * 2)));
      canvasW = Math.floor(cell * ((W - 1) + PAD_R * 2));
      canvasH = Math.floor(cell * ((H - 1) + PAD_R * 2));
      canvas.style.width = canvasW + 'px';
      canvas.style.height = canvasH + 'px';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(canvasW * dpr); canvas.height = Math.round(canvasH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
    }
    const ro = new ResizeObserver(resize); ro.observe(container); resize();

    const getHistory = () => history.slice();
    function notifyState() {
      opts.onState && opts.onState({ turn, over, sideNames: ['红', '黑'], history: getHistory() });
    }
    function finish(result, reason) {
      if (over) return;
      over = result;
      Sound[result.winner === localSide() ? 'win' : 'lose']();
      opts.onOver && opts.onOver({ ...result, reason });
      notifyState();
    }
    function canInteract() {
      if (over) return false;
      if (mode === 'online') return turn === localSide();
      if (mode === 'ai') return turn === RED;
      return true;
    }
    function applyMove(m, emit) {
      const ch = board[m.fy][m.fx];
      if (!ch || sideOf(ch) !== turn) return false;
      const ok = legalMoves(board, turn).some(v => v.fx === m.fx && v.fy === m.fy && v.tx === m.tx && v.ty === m.ty);
      if (!ok) return false;
      const notationStr = notation(board, m);
      const mover = turn;
      board[m.ty][m.tx] = ch; board[m.fy][m.fx] = '';
      history.push({ ...m, notation: notationStr, side: mover });
      lastMove = m; selected = null; legalCache = []; hint = null;
      if (m.cap && m.cap.toUpperCase() === 'K') {
        Sound.capture(); draw();
        finish({ winner: mover, text: (mover === RED ? '红方' : '黑方') + '斩将获胜' }, '吃将');
      } else {
        if (m.cap) Sound.capture(); else Sound.click();
        turn = 1 - turn;
        draw(); notifyState();
        const replies = legalMoves(board, turn);
        if (!replies.length) {
          finish({ winner: mover, text: (mover === RED ? '红方' : '黑方') + (inCheck(board, turn) ? '将死' : '困毙') + '获胜' },
            inCheck(board, turn) ? '将死' : '困毙');
        }
      }
      if (emit) opts.onMove && opts.onMove({ fx: m.fx, fy: m.fy, tx: m.tx, ty: m.ty }, { notation: notationStr, side: mover });
      return true;
    }
    function runAI() {
      if (destroyed || mode !== 'ai' || over || turn !== BLACK) return;
      aiTimer = setTimeout(() => {
        if (destroyed || over || turn !== BLACK) return;
        const m = chooseAI(board, BLACK, diff);
        if (m) applyMove(m, true);
      }, 180 + Math.random() * 140);
    }

    canvas.addEventListener('click', ev => {
      if (!canInteract()) return;
      const r = canvas.getBoundingClientRect();
      const cx = (ev.clientX - r.left) * (canvasW / r.width), cy = (ev.clientY - r.top) * (canvasH / r.height);
      const fx = Math.round((cx - pad()) / cell);
      const fy = Math.round((cy - pad()) / cell);
      const x = flipped() ? W - 1 - fx : fx;
      const y = flipped() ? H - 1 - fy : fy;
      if (!inBoard(x, y)) return;
      const ch = board[y][x];
      if (selected) {
        const hit = legalCache.find(v => v.tx === x && v.ty === y);
        if (hit) {
          if (applyMove({ fx: selected[0], fy: selected[1], tx: x, ty: y }, true) && mode === 'ai') runAI();
          return;
        }
      }
      if (ch && sideOf(ch) === localSide()) {
        selected = [x, y];
        legalCache = legalMoves(board, localSide()).filter(v => v.fx === x && v.fy === y);
        Sound.click(); draw();
      } else { selected = null; legalCache = []; draw(); }
    });

    function reset(newDiff) {
      if (aiTimer) clearTimeout(aiTimer);
      if (newDiff) diff = newDiff;
      board = initial(); turn = RED; history = []; over = null;
      selected = null; legalCache = []; lastMove = null; hint = null;
      draw(); notifyState();
      if (mode === 'ai') runAI();
    }

    notifyState();
    return {
      apply(move, remote) {
        const ok = applyMove(move, !remote);
        if (ok && mode === 'ai' && !remote) runAI();
        return ok;
      },
      canInteract, ai: runAI,
      undo() {
        if (over || !history.length) return false;
        const steps = mode === 'ai' ? Math.min(2, history.length) : 1;
        for (let i = 0; i < steps; i++) {
          const h = history.pop();
          board[h.fy][h.fx] = board[h.ty][h.tx];
          board[h.ty][h.tx] = h.cap || '';
          turn = h.side;
        }
        lastMove = history.length ? history[history.length - 1] : null;
        selected = null; legalCache = []; hint = null;
        draw(); notifyState(); return true;
      },
      hint() {
        if (over) return null;
        const m = chooseAI(board, localSide(), 3);
        if (!m) return null;
        hint = m; draw(); Sound.hint();
        return notation(board, m);
      },
      resign() { if (!over) finish({ winner: 1 - localSide(), text: '对手认输' }, '认输'); },
      getHistory,
      getState: () => ({ board: clone(board), turn, history, over, lastMove }),
      loadState(s) {
        if (!s || !s.board) return;
        board = s.board.map(r => r.slice()); turn = s.turn;
        history = s.history || []; over = s.over || null; lastMove = s.lastMove || null;
        draw(); notifyState();
      },
      setDifficulty(d) { diff = d; },
      reset,
      destroy() { destroyed = true; if (aiTimer) clearTimeout(aiTimer); ro.disconnect(); canvas.remove(); }
    };
  }

  global.Games = global.Games || {};
  global.Games.xiangqi = create;
})(window);
