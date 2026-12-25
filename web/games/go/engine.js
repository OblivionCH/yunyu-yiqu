/* 围棋 · 9/13/19 路可选 · 提子/气/劫/虚手/数子 · 三档 AI */
(function (global) {
  let SIZE = 9;
  const COLS = 'ABCDEFGHJKLMNOPQRST'; // 围棋列标跳过 I
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const STARS = {
    9: [[2, 2], [2, 6], [4, 4], [6, 2], [6, 6]],
    13: [[3, 3], [3, 9], [6, 6], [9, 3], [9, 9]],
    19: [[3, 3], [3, 9], [3, 15], [9, 3], [9, 9], [9, 15], [15, 3], [15, 9], [15, 15]]
  };
  const komi = () => (SIZE === 19 ? 7.5 : 6.5); // 白方贴目
  const inB = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;
  const makeBoard = () => Array.from({ length: SIZE }, () => new Uint8Array(SIZE));
  const bstr = b => b.map(r => Array.from(r).join('')).join('');
  const coord = (x, y) => COLS[x] + (SIZE - y);

  function group(board, x, y, out) {
    const color = board[y][x];
    const stones = [], libs = new Set(), seen = new Set();
    const stack = [[x, y]];
    while (stack.length) {
      const [cx, cy] = stack.pop();
      const k = cy * SIZE + cx;
      if (seen.has(k)) continue;
      seen.add(k); stones.push([cx, cy]);
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx, ny = cy + dy;
        if (!inB(nx, ny)) continue;
        const v = board[ny][nx];
        if (v === 0) libs.add(ny * SIZE + nx);
        else if (v === color) stack.push([nx, ny]);
      }
    }
    if (out) out.stones = stones;
    return { stones, liberties: libs.size, libSet: libs };
  }

  function tryMove(board, x, y, color, prevHash) {
    if (!inB(x, y) || board[y][x]) return null;
    const next = board.map(r => Uint8Array.from(r));
    next[y][x] = color;
    let captured = 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!inB(nx, ny) || next[ny][nx] !== 3 - color) continue;
      const g = group(next, nx, ny);
      if (g.liberties === 0) {
        for (const [sx, sy] of g.stones) { next[sy][sx] = 0; captured++; }
      }
    }
    const self = group(next, x, y);
    if (self.liberties === 0) return null; // 自杀禁着
    const hash = bstr(next);
    if (prevHash && hash === prevHash) return null; // 简单劫禁着
    return { board: next, captured, hash, selfLibs: self.liberties };
  }

  function legalMoves(board, color, prevHash) {
    const res = [];
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const r = tryMove(board, x, y, color, prevHash);
      if (r) res.push({ x, y, ...r });
    }
    return res;
  }

  function isEye(board, x, y, color) {
    if (board[y][x]) return false;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!inB(nx, ny) || board[ny][nx] !== color) return false;
    }
    return true;
  }

  function evaluate(board, aiColor) {
    let score = 0;
    const visited = new Uint8Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const v = board[y][x];
      if (!v || visited[y * SIZE + x]) continue;
      const g = group(board, x, y);
      for (const [sx, sy] of g.stones) visited[sy * SIZE + sx] = 1;
      const edge = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
      const posBonus = edge === 0 ? 4 : (edge === 1 ? 7 : (edge === 2 ? 6 : 3));
      const val = 16 + posBonus + Math.min(g.liberties, 6) * 2.5 + Math.min(g.stones.length, 8) * 1.2;
      score += (v === aiColor ? val : -val);
      if (g.liberties <= 1) score += (v === aiColor ? -28 : 28); // 打吃/被打吃
    }
    // 空地归属估计
    const seen = new Set();
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      if (board[y][x] || seen.has(y * SIZE + x)) continue;
      const stack = [[x, y]], cells = [], border = new Set();
      seen.add(y * SIZE + x);
      while (stack.length) {
        const [cx, cy] = stack.pop(); cells.push([cx, cy]);
        for (const [dx, dy] of DIRS) {
          const nx = cx + dx, ny = cy + dy;
          if (!inB(nx, ny)) continue;
          const k = ny * SIZE + nx;
          if (!board[ny][nx]) { if (!seen.has(k)) { seen.add(k); stack.push([nx, ny]); } }
          else border.add(board[ny][nx]);
        }
      }
      if (border.size === 1) {
        const owner = border.has(1) ? 1 : 2;
        score += (owner === aiColor ? 1 : -1) * cells.length * 3;
      }
    }
    return score;
  }

  function chooseAI(board, aiColor, difficulty, prevHash) {
    let moves = legalMoves(board, aiColor, prevHash);
    if (!moves.length) return { pass: true };
    moves = moves.filter(m => !isEye(board, m.x, m.y, aiColor));
    if (!moves.length) moves = legalMoves(board, aiColor, prevHash);
    if (!moves.length) return { pass: true };

    for (const m of moves) {
      m.heur = m.captured * 45 + Math.min(m.selfLibs, 5) * 4 + Math.random() * (difficulty === 1 ? 35 : 3);
    }
    moves.sort((a, b) => b.heur - a.heur);
    if (difficulty === 1) {
      const pool = moves.slice(0, Math.min(18, moves.length));
      return pool[Math.floor(Math.random() * pool.length)];
    }

    const big = SIZE >= 13;
    const deadline = Date.now() + (big ? 1200 : 900);
    const top = moves.slice(0, difficulty === 3 ? (big ? 8 : 14) : (big ? 8 : 10));
    let best = top[0], bestVal = -Infinity;
    for (const m of top) {
      if (Date.now() > deadline && bestVal > -Infinity) break;
      let val = evaluate(m.board, aiColor) + m.captured * 12 + m.heur * .18;
      if (difficulty === 3) {
        const replies = legalMoves(m.board, 3 - aiColor, prevHash).filter(r => !isEye(m.board, r.x, r.y, 3 - aiColor));
        replies.sort((a, b) => b.captured - a.captured);
        let worst = Infinity;
        for (const r of replies.slice(0, big ? 4 : 8)) {
          const s = -evaluate(r.board, aiColor) - r.captured * 18;
          if (s < worst) worst = s;
        }
        if (worst !== Infinity) val = val * 0.45 + worst * 0.55;
      } else {
        val += Math.random() * 6;
      }
      if (val > bestVal) { bestVal = val; best = m; }
    }
    return best;
  }

  function scoreBoard(board) {
    const seen = new Set();
    let black = 0, white = 0;
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      if (board[y][x] === 1) black++;
      else if (board[y][x] === 2) white++;
      else if (!seen.has(y * SIZE + x)) {
        const stack = [[x, y]], cells = [], border = new Set();
        seen.add(y * SIZE + x);
        while (stack.length) {
          const [cx, cy] = stack.pop(); cells.push([cx, cy]);
          for (const [dx, dy] of DIRS) {
            const nx = cx + dx, ny = cy + dy;
            if (!inB(nx, ny)) continue;
            const k = ny * SIZE + nx;
            if (!board[ny][nx]) { if (!seen.has(k)) { seen.add(k); stack.push([nx, ny]); } }
            else border.add(board[ny][nx]);
          }
        }
        if (border.size === 1) {
          if (border.has(1)) black += cells.length;
          else white += cells.length;
        }
      }
    }
    return { black, white: white + komi() };
  }

  function create(opts) {
    const { container, mode, seat, difficulty } = opts;
    SIZE = [9, 13, 19].includes(Number(opts.size)) ? Number(opts.size) : 9;
    let diff = difficulty || 1;
    let board = makeBoard(), turn = 0, history = [], over = null;
    let prevHash = '', currentHash = bstr(board), last = null, passCount = 0;
    let aiTimer = null, destroyed = false;

    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    let size = 500;
    const pad = () => size * 0.068;
    const step = () => (size - pad() * 2) / (SIZE - 1);
    const px = x => pad() + x * step();

    function draw() {
      ctx.clearRect(0, 0, size, size);
      const bg = ctx.createLinearGradient(0, 0, size, size);
      bg.addColorStop(0, '#f0d09c'); bg.addColorStop(1, '#dfb477');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(150,100,45,.055)'; ctx.lineWidth = 1;
      for (let i = 0; i < size; i += 7) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i + 3); ctx.stroke(); }
      ctx.strokeStyle = '#6f4d28'; ctx.lineWidth = Math.max(1, size / 440);
      for (let i = 0; i < SIZE; i++) {
        ctx.beginPath(); ctx.moveTo(px(0), px(i)); ctx.lineTo(px(SIZE - 1), px(i)); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(px(i), px(0)); ctx.lineTo(px(i), px(SIZE - 1)); ctx.stroke();
      }
      ctx.fillStyle = '#5e3f1f';
      (STARS[SIZE] || []).forEach(([x, y]) => {
        ctx.beginPath(); ctx.arc(px(x), px(y), Math.max(2, step() * .09), 0, Math.PI * 2); ctx.fill();
      });
      ctx.fillStyle = 'rgba(100,70,36,.55)';
      ctx.font = Math.max(7, size / (SIZE * 5.2)) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < SIZE; i++) {
        ctx.fillText(COLS[i], px(i), pad() * .42);
        ctx.fillText(String(SIZE - i), pad() * .42, px(i));
      }
      const r = step() * .46;
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const v = board[y][x];
        if (!v) continue;
        const cx = px(x), cy = px(y);
        ctx.save();
        ctx.shadowColor = 'rgba(60,40,18,.35)'; ctx.shadowBlur = r * .32; ctx.shadowOffsetY = r * .13;
        const g = ctx.createRadialGradient(cx - r * .3, cy - r * .35, r * .1, cx, cy, r);
        if (v === 1) { g.addColorStop(0, '#5b625d'); g.addColorStop(.55, '#2a322e'); g.addColorStop(1, '#101613'); }
        else { g.addColorStop(0, '#ffffff'); g.addColorStop(.7, '#f2eadb'); g.addColorStop(1, '#c8bda9'); }
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        if (last && last.x === x && last.y === y) {
          ctx.fillStyle = v === 1 ? '#e35d4b' : '#b84434';
          ctx.beginPath(); ctx.arc(cx, cy, r * .23, 0, Math.PI * 2); ctx.fill();
        }
      }
      if (passCount) {
        ctx.fillStyle = 'rgba(184,68,52,.85)';
        ctx.font = `bold ${Math.max(11, size / 34)}px sans-serif`;
        ctx.textAlign = 'right';
        ctx.fillText('虚手 ' + passCount, size - pad() * .3, size - pad() * .35);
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

    const localSide = () => mode === 'ai' ? 0 : (mode === 'local' ? turn : (seat === 0 ? 0 : 1));
    const getHistory = () => history.slice();
    function notifyState() {
      opts.onState && opts.onState({ turn, over, sideNames: ['黑', '白'], history: getHistory(), passCount });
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
      if (mode === 'ai') return turn === 0;
      return true;
    }
    function play(move, emit) {
      if (over) return false;
      const who = turn === 0 ? 1 : 2;
      if (move.pass) {
        passCount++; history.push({ pass: true, side: turn });
        if (passCount >= 2) {
          const sc = scoreBoard(board);
          const w = sc.black > sc.white ? 0 : 1;
          draw();
          finish({ winner: w, text: `数子：黑 ${sc.black} 目 · 白 ${sc.white.toFixed(1)} 目` }, '双方虚手终局');
        } else {
          turn = 1 - turn; draw(); notifyState();
        }
        if (emit) opts.onMove && opts.onMove({ pass: true }, { notation: '虚手', side: who === 1 ? 0 : 1 });
        return true;
      }
      const res = tryMove(board, move.x, move.y, who, prevHash);
      if (!res) return false;
      prevHash = currentHash;
      currentHash = res.hash;
      board = res.board;
      last = { x: move.x, y: move.y };
      passCount = 0;
      history.push({ x: move.x, y: move.y, captured: res.captured, side: who === 1 ? 0 : 1 });
      if (res.captured) Sound.capture(); else Sound.stone();
      turn = 1 - turn;
      draw(); notifyState();
      if (emit) opts.onMove && opts.onMove({ x: move.x, y: move.y }, { notation: coord(move.x, move.y), side: who === 1 ? 0 : 1 });
      return true;
    }
    function runAI() {
      if (destroyed || mode !== 'ai' || over || turn !== 1) return;
      aiTimer = setTimeout(() => {
        if (destroyed || over || turn !== 1) return;
        const m = chooseAI(board, 2, diff, prevHash);
        play(m, true);
      }, 200 + Math.random() * 150);
    }
    canvas.addEventListener('click', ev => {
      if (!canInteract()) return;
      const r = canvas.getBoundingClientRect();
      const x = Math.round(((ev.clientX - r.left) * (size / r.width) - pad()) / step());
      const y = Math.round(((ev.clientY - r.top) * (size / r.height) - pad()) / step());
      if (!inB(x, y)) return;
      if (play({ x, y }, true) && mode === 'ai') runAI();
    });
    function reset(newDiff) {
      if (aiTimer) clearTimeout(aiTimer);
      if (newDiff) diff = newDiff;
      board = makeBoard(); turn = 0; history = []; over = null;
      prevHash = ''; currentHash = bstr(board); last = null; passCount = 0;
      draw(); notifyState(); if (mode === 'ai') runAI();
    }

    notifyState();
    return {
      size: SIZE,
      apply(move, remote) {
        const ok = play(move, !remote);
        if (ok && mode === 'ai' && !remote) runAI();
        return ok;
      },
      canInteract, ai: runAI,
      pass() { if (!canInteract()) return false; return play({ pass: true }, true); },
      finish() {
        if (over) return;
        const sc = scoreBoard(board);
        const w = sc.black > sc.white ? 0 : 1;
        finish({ winner: w, text: `数子：黑 ${sc.black} 目 · 白 ${sc.white.toFixed(1)} 目（贴 ${komi()} 目）` }, '终局数子');
      },
      undo() {
        if (over || !history.length) return false;
        if (aiTimer) clearTimeout(aiTimer);
        const steps = mode === 'ai' ? Math.min(2, history.length) : 1;
        // 从开局重放以恢复精确劫状态
        const saved = history.slice(0, history.length - steps);
        let b = makeBoard(), ph = '', ch = bstr(b), t = 0, pc = 0, lst = null;
        for (const mv of saved) {
          if (mv.pass) { pc++; t = 1 - t; continue; }
          const r = tryMove(b, mv.x, mv.y, t === 0 ? 1 : 2, ph);
          if (!r) break;
          ph = ch; ch = r.hash; b = r.board; lst = { x: mv.x, y: mv.y }; t = 1 - t; pc = 0;
        }
        board = b; prevHash = ph; currentHash = ch; turn = t; passCount = pc; last = lst;
        history = saved; draw(); notifyState(); return true;
      },
      hint() {
        if (over) return null;
        const m = chooseAI(board, turn === 0 ? 1 : 2, 3, prevHash);
        Sound.hint();
        return m.pass ? '建议虚手' : coord(m.x, m.y);
      },
      resign() { if (!over) finish({ winner: 1 - localSide(), text: '对手认输' }, '认输'); },
      getHistory,
      getState: () => ({ board: board.map(r => Array.from(r)), turn, history, over, last, passCount, prevHash, currentHash }),
      loadState(s) {
        if (!s || !s.board) return;
        board = s.board.map(r => Uint8Array.from(r)); turn = s.turn;
        history = s.history || []; over = s.over || null; last = s.last || null;
        passCount = s.passCount || 0; prevHash = s.prevHash || ''; currentHash = s.currentHash || bstr(board);
        draw(); notifyState();
      },
      setDifficulty(d) { diff = d; },
      reset,
      destroy() { destroyed = true; if (aiTimer) clearTimeout(aiTimer); ro.disconnect(); canvas.remove(); }
    };
  }

  global.Games = global.Games || {};
  global.Games.go = create;
})(window);
