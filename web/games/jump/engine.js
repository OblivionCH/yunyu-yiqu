/* 跳棋（中国跳棋）· 六角星 121 孔 · 2–6 人 · 单步/连跳 · 三档 AI */
(function (global) {
  const SQRT3 = Math.sqrt(3);
  const DIRS = [[1, -1, 0], [1, 0, -1], [0, 1, -1], [-1, 1, 0], [-1, 0, 1], [0, -1, 1]];
  const COLORS = ['#c93b2b', '#2d6fa8', '#2e8b57', '#d99724', '#7b4fa3', '#139a94'];
  const COLOR_NAMES = ['红', '蓝', '绿', '黄', '紫', '青'];
  const LETTERS = 'ABCDEFGHIJKLMNOPQ';

  // 立方坐标 (a+b+c=0)：两块边长 13 的三角形交叠成 121 孔六角星
  const cells = [], keyToId = new Map();
  for (let a = -8; a <= 8; a++) for (let b = -8; b <= 8; b++) {
    const c = -a - b;
    if (Math.max(a, b, c) <= 4 || Math.min(a, b, c) >= -4) {
      const id = cells.length;
      cells.push({ a, b, c, x: (a - b) / 2, y: (a + b) * SQRT3 / 2 });
      keyToId.set(a + ',' + b + ',' + c, id);
    }
  }
  const N = cells.length; // 121
  const at = (a, b, c) => {
    const id = keyToId.get(a + ',' + b + ',' + c);
    return id === undefined ? -1 : id;
  };
  const adj = cells.map(c => DIRS.map(d => at(c.a + d[0], c.b + d[1], c.c + d[2])));
  // 每个方向上的整条射线，供「对称空跳」扫描支点
  const rays = cells.map(c => DIRS.map(d => {
    const ray = [];
    let a = c.a + d[0], b = c.b + d[1], cc = c.c + d[2];
    while (true) {
      const id = at(a, b, cc);
      if (id < 0) break;
      ray.push(id);
      a += d[0]; b += d[1]; cc += d[2];
    }
    return ray;
  }));

  // 6 个尖角出发区（各 10 孔），互为对角：(0,3) (1,4) (2,5)
  const homeOf = [];
  for (let p = 0; p < 6; p++) {
    const ids = [];
    for (let i = 0; i < N; i++) {
      const c = cells[i];
      const v = p < 3 ? [c.a, c.b, c.c][p] : -[c.a, c.b, c.c][p - 3];
      if (v >= 5) ids.push(i);
    }
    homeOf.push(ids);
  }
  const goalOf = p => homeOf[(p + 3) % 6];
  const TIP = [[8, -4, -4], [-4, 8, -4], [-4, -4, 8], [-8, 4, 4], [4, -8, 4], [4, 4, -8]]
    .map(([a, b, c]) => at(a, b, c));

  // 各人数下的座位站位，优先安排对角与均匀分布
  const SEAT_POINTS = {
    2: [2, 5],
    3: [2, 0, 1],
    4: [2, 5, 0, 3],
    5: [2, 5, 0, 3, 1],
    6: [2, 5, 0, 3, 1, 4]
  };

  // 每个尖角到其目标区的距离与是否在目标区
  const hexDist = (c1, c2) => Math.max(Math.abs(c1.a - c2.a), Math.abs(c1.b - c2.b), Math.abs(c1.c - c2.c));
  const distToGoal = [], inGoal = [];
  for (let p = 0; p < 6; p++) {
    const goal = goalOf(p);
    distToGoal.push(cells.map(c => Math.min(...goal.map(g => hexDist(c, cells[g])))));
    const set = new Set(goal);
    inGoal.push(cells.map((_, i) => set.has(i)));
  }

  // 星形外轮廓 12 个顶点（6 尖 + 6 凹）
  const STAR = [
    [8, -4, -4], [-4, 8, -4], [-4, -4, 8], [-8, 4, 4], [4, -8, 4], [4, 4, -8],
    [4, -4, 0], [0, 4, -4], [-4, 4, 0], [-4, 0, 4], [0, -4, 4], [4, 0, -4]
  ].map(([a, b, c]) => ({ x: (a - b) / 2, y: (a + b) * SQRT3 / 2, ang: Math.atan2((a + b) * SQRT3 / 2, (a - b) / 2) }))
   .sort((u, v) => u.ang - v.ang);

  function label(id) {
    const c = cells[id];
    return LETTERS[c.a + 8] + (c.c + 9);
  }
  function describe(move, side, points) {
    const from = label(move.from), to = label(move.path[move.path.length - 1]);
    const jumped = (move.jumps || 0) > 0 || move.path.length > 1;
    const prefix = side !== undefined && points ? COLOR_NAMES[points[side]] + ' ' : '';
    return prefix + from + (jumped ? '⇢' : '→') + to + ((move.jumps || 0) > 1 ? ' ×' + move.jumps : '');
  }

  // rule: 'seesaw' 对称空跳（含隔空等距跳与相邻跳）/ 'adjacent' 传统隔一子跳
  function movesFor(board, from, rule) {
    const seesaw = rule !== 'adjacent';
    const out = [];
    for (let d = 0; d < 6; d++) {
      const to = adj[from][d];
      if (to >= 0 && board[to] === 0) out.push({ from, path: [to], jumps: 0 });
    }
    const seen = new Set([from]);
    const work = board.slice();
    work[from] = 0; // 起跳后原孔视为空
    function dfs(cur, path, jumps) {
      if (jumps >= 6 || out.length >= 600) return;
      for (let d = 0; d < 6; d++) {
        const ray = rays[cur][d];
        const maxK = seesaw ? Math.floor(ray.length / 2) : 1;
        for (let k = 1; k <= maxK; k++) {
          const pivot = ray[k - 1], land = ray[2 * k - 1];
          if (land === undefined || seen.has(land)) continue;
          if (work[pivot] === 0 || work[land] !== 0) continue;
          // 支点与起跳点之间 k-1 孔全空；支点与落点之间 k-1 孔全空
          let clear = true;
          for (let i = 0; i < k - 1; i++) if (work[ray[i]] !== 0) { clear = false; break; }
          if (!clear) continue;
          for (let i = k; i < 2 * k - 1; i++) if (work[ray[i]] !== 0) { clear = false; break; }
          if (!clear) continue;
          seen.add(land);
          const next = path.concat(land);
          out.push({ from, path: next, jumps: jumps + 1 });
          dfs(land, next, jumps + 1);
          seen.delete(land);
          if (out.length >= 600) return;
        }
      }
    }
    dfs(from, [], 0);
    return out;
  }

  function allMoves(board, side, rule) {
    const val = side + 1, out = [];
    for (let i = 0; i < N; i++) if (board[i] === val) {
      const ms = movesFor(board, i, rule);
      for (const m of ms) out.push(m);
    }
    return out;
  }

  function validateMove(board, side, move, rule) {
    if (!move || !Number.isInteger(move.from) || !Array.isArray(move.path) || !move.path.length) return false;
    if (move.from < 0 || move.from >= N || board[move.from] !== side + 1) return false;
    const legal = movesFor(board, move.from, rule);
    return legal.some(m => m.path.length === move.path.length && m.path.every((v, i) => v === move.path[i]));
  }


  function create(opts) {
    const { container, mode, seat, difficulty, playerCount, names, jumpRule } = opts;
    let diff = difficulty || 1;
    let rule = jumpRule === 'adjacent' ? 'adjacent' : 'seesaw';
    let seatNames = names ? names.slice() : [];
    const count = Math.min(6, Math.max(2, playerCount || 2));
    const points = SEAT_POINTS[count];

    const canvas = document.createElement('canvas');
    canvas.style.touchAction = 'manipulation';
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    let W = 460, H = 460;

    let board = new Array(N).fill(0);
    for (let s = 0; s < count; s++) for (const id of homeOf[points[s]]) board[id] = s + 1;
    let turn = 0, over = null, history = [], active = Array(count).fill(true);
    let selected = -1, legalForSelected = [], hintMove = null, lastMove = null;
    let aiTimer = null, destroyed = false;

    const nameOf = s => seatNames[s] || (mode === 'ai' ? (s === 0 ? '你' : '电脑' + s)
      : mode === 'local' ? '玩家' + (s + 1) : '棋友' + (s + 1));
    const isAITurn = () => mode === 'ai' && turn !== 0 && active[turn] && !over;
    const localSide = () => mode === 'ai' ? 0 : (mode === 'local' ? turn : (seat === null ? 0 : seat));

    function nextActive(from) {
      for (let k = 1; k <= count; k++) {
        const s = (from + k) % count;
        if (active[s]) return s;
      }
      return from;
    }

    function notifyState() {
      opts.onState && opts.onState(getState());
    }

    function getState() {
      const players = Array.from({ length: count }, (_, s) => ({
        seat: s, name: nameOf(s), color: COLORS[points[s]], sideName: COLOR_NAMES[points[s]],
        point: points[s], done: goalOf(points[s]).filter(id => board[id] === s + 1).length,
        active: active[s], current: turn === s && !over
      }));
      return { turn, over, sideNames: COLOR_NAMES.slice(0, count), players,
        history: history.map(h => describe(h.move, h.side, points)) };
    }

    /* ── 绘制 ── */
    function draw() {
      ctx.clearRect(0, 0, W, H);
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#f3dcb4'); bg.addColorStop(1, '#dfb77c');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(140,95,45,.05)'; ctx.lineWidth = 1;
      for (let i = 0; i < W; i += 9) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(W, i + 5); ctx.stroke(); }

      const g = geom();
      const unit = g.unit, px = g.px, py = g.py;
      const holeR = unit * 0.33, stoneR = unit * 0.43;

      // 星形底纹
      ctx.save();
      ctx.beginPath();
      STAR.forEach((v, i) => { const x = px(v), y = py(v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,248,230,.34)'; ctx.fill();
      ctx.strokeStyle = 'rgba(130,86,40,.35)'; ctx.lineWidth = Math.max(1, unit * 0.035); ctx.stroke();
      ctx.restore();

      // 目标区提示：给每位在场玩家的目标 10 孔描淡色圈
      for (let s = 0; s < count; s++) {
        if (!active[s]) continue;
        const goal = goalOf(points[s]);
        ctx.strokeStyle = COLORS[points[s]] + '66';
        ctx.lineWidth = Math.max(1.2, unit * 0.055);
        for (const id of goal) {
          const c = cells[id];
          ctx.beginPath(); ctx.arc(px(c), py(c), holeR * 1.12, 0, Math.PI * 2); ctx.stroke();
        }
      }

      // 孔位与棋子
      for (let i = 0; i < N; i++) {
        const c = cells[i], x = px(c), y = py(c);
        ctx.fillStyle = 'rgba(105,68,30,.28)';
        ctx.beginPath(); ctx.arc(x, y + unit * 0.03, holeR, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#b8874d';
        ctx.beginPath(); ctx.arc(x, y, holeR * 0.92, 0, Math.PI * 2); ctx.fill();
        const who = board[i];
        if (who) {
          const color = COLORS[points[who - 1]];
          ctx.save();
          ctx.shadowColor = 'rgba(55,35,15,.32)'; ctx.shadowBlur = stoneR * .32; ctx.shadowOffsetY = stoneR * .1;
          const g = ctx.createRadialGradient(x - stoneR * .3, y - stoneR * .35, stoneR * .1, x, y, stoneR);
          g.addColorStop(0, '#ffffff'); g.addColorStop(.35, color); g.addColorStop(1, shade(color, -0.24));
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, stoneR, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
          ctx.strokeStyle = 'rgba(60,40,20,.28)'; ctx.lineWidth = Math.max(1, unit * .025);
          ctx.beginPath(); ctx.arc(x, y, stoneR * .96, 0, Math.PI * 2); ctx.stroke();
          if (!active[who - 1]) {
            ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = Math.max(1.5, unit * .06);
            ctx.beginPath(); ctx.moveTo(x - stoneR * .4, y - stoneR * .4); ctx.lineTo(x + stoneR * .4, y + stoneR * .4);
            ctx.moveTo(x + stoneR * .4, y - stoneR * .4); ctx.lineTo(x - stoneR * .4, y + stoneR * .4); ctx.stroke();
          }
        }
      }

      // 上一手轨迹
      if (lastMove) {
        ctx.strokeStyle = 'rgba(46,107,86,.55)'; ctx.lineWidth = Math.max(1.5, unit * .07);
        ctx.setLineDash([unit * .12, unit * .1]);
        ctx.beginPath();
        [lastMove.from].concat(lastMove.path).forEach((id, k) => {
          const c = cells[id]; k ? ctx.lineTo(px(c), py(c)) : ctx.moveTo(px(c), py(c));
        });
        ctx.stroke(); ctx.setLineDash([]);
      }

      // 选中棋子与可走落点
      if (selected >= 0 && legalForSelected.length) {
        const c = cells[selected];
        ctx.strokeStyle = '#2e6b56'; ctx.lineWidth = Math.max(2, unit * .09);
        ctx.beginPath(); ctx.arc(px(c), py(c), stoneR * 1.14, 0, Math.PI * 2); ctx.stroke();
        const ends = new Map();
        for (const m of legalForSelected) {
          const last = m.path[m.path.length - 1];
          if (!ends.has(last) || m.jumps > ends.get(last)) ends.set(last, m.jumps);
        }
        for (const [id, jumps] of ends) {
          const t = cells[id];
          ctx.fillStyle = jumps ? 'rgba(46,107,86,.28)' : 'rgba(46,107,86,.16)';
          ctx.beginPath(); ctx.arc(px(t), py(t), holeR * (jumps ? 1.05 : .8), 0, Math.PI * 2); ctx.fill();
          if (jumps) {
            ctx.strokeStyle = '#2e6b56'; ctx.lineWidth = Math.max(1.5, unit * .055);
            ctx.beginPath(); ctx.arc(px(t), py(t), holeR * 1.05, 0, Math.PI * 2); ctx.stroke();
          }
        }
      }

      // 提示
      if (hintMove) {
        const a = cells[hintMove.from], b = cells[hintMove.path[hintMove.path.length - 1]];
        ctx.strokeStyle = '#c93b2b'; ctx.lineWidth = Math.max(2, unit * .08);
        ctx.setLineDash([unit * .14, unit * .1]);
        ctx.beginPath();
        [hintMove.from].concat(hintMove.path).forEach((id, k) => {
          const c = cells[id]; k ? ctx.lineTo(px(c), py(c)) : ctx.moveTo(px(c), py(c));
        });
        ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(px(b), py(b), stoneR * 1.15, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(px(a), py(a), stoneR * 1.15, 0, Math.PI * 2); ctx.stroke();
      }

      // 尖角席位标记
      for (let s = 0; s < count; s++) {
        const c = cells[TIP[points[s]]];
        const dx = px(c) - W / 2, dy = py(c) - H / 2;
        const len = Math.hypot(dx, dy) || 1;
        const tx = W / 2 + dx + (dx / len) * unit * 0.72;
        const ty = H / 2 + dy + (dy / len) * unit * 0.72;
        ctx.fillStyle = active[s] ? COLORS[points[s]] : '#9aa39a';
        ctx.beginPath(); ctx.arc(tx, ty, Math.max(9, unit * 0.34), 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fffdf8';
        ctx.font = `bold ${Math.max(10, unit * 0.34)}px sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(s + 1), tx, ty + 0.5);
      }
    }
    // 视角：把当前下棋方的出发角转到正下方，目标角转到正上方（六角星 60° 旋转对称，棋盘不变形）
    function geom() {
      const pad = Math.max(22, Math.min(W, H) * 0.05);
      const unit = Math.min((W - pad * 2) / 12, (H - pad * 2) / (8 * SQRT3 + 1.8));
      const me = localSide();
      const tip = cells[TIP[points[me]]];
      const ang = Math.PI / 2 - Math.atan2(tip.y, tip.x);
      const cos = Math.cos(ang), sin = Math.sin(ang);
      return {
        pad, unit, cos, sin,
        px: c => W / 2 + (c.x * cos - c.y * sin) * unit,
        py: c => H / 2 + (c.x * sin + c.y * cos) * unit
      };
    }
    function shade(hex, amt) {
      const n = parseInt(hex.slice(1), 16);
      const f = v => Math.max(0, Math.min(255, Math.round(v + 255 * amt)));
      return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
    }

    function resize() {
      W = container.clientWidth || 460;
      H = container.clientHeight || W;
      canvas.style.width = W + 'px';
      canvas.style.height = H + 'px';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    }
    const ro = new ResizeObserver(resize); ro.observe(container); resize();

    /* ── AI ── */
    function scoreMove(b, side, move) {
      const p = points[side], goal = goalOf(p);
      const from = move.from, to = move.path[move.path.length - 1];
      let s = (distToGoal[p][from] - distToGoal[p][to]) * 12;
      if (inGoal[p][to]) s += 20;
      if (inGoal[p][from]) s -= 12;
      s += move.jumps * 3.5;
      const home = new Set(homeOf[p]);
      if (home.has(from) && !home.has(to)) s += 7;
      let crowd = 0;
      for (let d = 0; d < 6; d++) { const nb = adj[to][d]; if (nb >= 0 && b[nb] === side + 1) crowd++; }
      s -= crowd * (diff >= 2 ? 2.2 : 0.8);
      return s;
    }
    function bestMove(side, aggressive) {
      const moves = allMoves(board, side, rule);
      if (!moves.length) return null;
      for (const m of moves) m.score = scoreMove(board, side, m);
      moves.sort((a, b) => b.score - a.score);
      if (diff === 1) {
        const pool = moves.slice(0, Math.max(1, Math.ceil(moves.length * 0.45)));
        return pool[Math.floor(Math.random() * pool.length)];
      }
      if (diff === 2) {
        const pool = moves.slice(0, Math.min(3, moves.length));
        return pool[Math.floor(Math.random() * pool.length)];
      }
      // 大师：评估前 6 手后对手最远推进，抑制送跳板
      const top = moves.slice(0, 6);
      const opps = [];
      for (let k = 1; k <= count; k++) {
        const o = (side + k) % count;
        if (active[o] && o !== side) opps.push(o);
      }
      let best = top[0], bestVal = -Infinity;
      for (const m of top) {
        const b = board.slice();
        b[m.from] = 0; b[m.path[m.path.length - 1]] = side + 1;
        let threat = 0;
        if (aggressive !== false && opps.length) {
          for (const o of opps) {
            let gain = 0;
            const om = allMoves(b, o, rule);
            for (const cand of om) {
              const sc = scoreMove(b, o, cand);
              if (sc > gain) gain = sc;
              if (gain > 45) break;
            }
            threat = Math.max(threat, gain);
          }
        }
        const val = m.score - threat * 0.42;
        if (val > bestVal) { bestVal = val; best = m; }
      }
      return best;
    }
    function scheduleAI() {
      if (aiTimer) clearTimeout(aiTimer);
      if (!isAITurn()) return;
      const side = turn;
      aiTimer = setTimeout(() => {
        aiTimer = null;
        if (destroyed || over || turn !== side || !isAITurn()) return;
        const m = bestMove(side);
        if (m) placeMove(m, false);
      }, 340);
    }

    /* ── 落子 ── */
    function placeMove(move, remote) {
      if (over || !active[turn]) return false;
      const side = turn;
      if (!validateMove(board, side, move, rule)) return false;
      const next = board.slice();
      next[move.from] = 0;
      next[move.path[move.path.length - 1]] = side + 1;
      board = next;
      history.push({ side, move: { from: move.from, path: move.path.slice(), jumps: move.jumps || 0 } });
      lastMove = { from: move.from, path: move.path.slice(), side };
      selected = -1; legalForSelected = []; hintMove = null;

      const goal = goalOf(points[side]);
      if (goal.every(id => board[id] === side + 1)) {
        over = { winner: side, text: `${nameOf(side)}（${COLOR_NAMES[points[side]]}）率先把 10 颗棋子全部跳入对面三角！`, reason: '达成目标' };
        Sound.win();
      } else {
        turn = nextActive(side);
        const left = active.filter(Boolean).length;
        if (left === 1) {
          const last = active.findIndex(Boolean);
          over = { winner: last, text: `${nameOf(last)} 成为最后留在棋盘上的玩家`, reason: '其余玩家均认输' };
          Sound.win();
        }
      }
      draw(); notifyState();
      if (!remote) {
        Sound.stone();
        opts.onMove && opts.onMove({ from: move.from, path: move.path.slice(), jumps: move.jumps || 0 },
          { notation: describe(move, side, points), side });
      }
      if (over) opts.onOver && opts.onOver(over);
      else scheduleAI();
      return true;
    }

    /* ── 交互 ── */
    canvas.addEventListener('click', ev => {
      if (over || !canInteract()) return;
      const r = canvas.getBoundingClientRect();
      const mx = (ev.clientX - r.left) * (W / r.width), my = (ev.clientY - r.top) * (H / r.height);
      const g = geom(), unit = g.unit;
      const dx = (mx - W / 2) / unit, dy = (my - H / 2) / unit;
      const bx = dx * g.cos + dy * g.sin, by = -dx * g.sin + dy * g.cos;
      let hit = -1, bestD = 0.62;
      for (let i = 0; i < N; i++) {
        const d = Math.hypot(bx - cells[i].x, by - cells[i].y);
        if (d < bestD) { bestD = d; hit = i; }
      }
      if (hit < 0) { selected = -1; legalForSelected = []; draw(); return; }
      const me = localSide();
      if (selected >= 0 && legalForSelected.length) {
        const move = legalForSelected.find(m => m.path[m.path.length - 1] === hit);
        if (move) { placeMove(move, false); return; }
      }
      if (board[hit] === me + 1) {
        selected = hit === selected ? -1 : hit;
        legalForSelected = selected >= 0 ? movesFor(board, selected, rule) : [];
        hintMove = null;
        Sound.click();
      } else { selected = -1; legalForSelected = []; }
      draw();
    });

    function canInteract() {
      if (over) return false;
      if (mode === 'online') return seat !== null && seat >= 0 && seat < count && turn === seat && active[seat];
      if (mode === 'ai') return turn === 0;
      return true;
    }

    /* ── 对外接口 ── */
    function undo() {
      if (!history.length || mode === 'online') return false;
      if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
      let drop = 1;
      if (mode === 'ai') {
        drop = 0;
        for (let i = history.length - 1; i >= 0; i--) {
          drop++;
          if (history[i].side === 0) break;
        }
      }
      history.splice(history.length - drop, drop);
      board = new Array(N).fill(0);
      for (let s = 0; s < count; s++) for (const id of homeOf[points[s]]) board[id] = s + 1;
      for (const h of history) {
        board[h.move.from] = 0;
        board[h.move.path[h.move.path.length - 1]] = h.side + 1;
      }
      const last = history[history.length - 1];
      turn = last ? nextActive(last.side) : 0;
      over = null; selected = -1; legalForSelected = []; hintMove = null;
      lastMove = last ? { from: last.move.from, path: last.move.path.slice(), side: last.side } : null;
      draw(); notifyState();
      scheduleAI();
      return true;
    }

    function hint() {
      if (over) return null;
      const side = turn;
      const m = bestMove(side, false);
      if (!m) return null;
      hintMove = m;
      Sound.hint();
      draw();
      return describe(m, side, points);
    }

    function resign(who) {
      if (over) return;
      const s = who !== undefined && who !== null ? who : (mode === 'online' ? seat : turn);
      if (s < 0 || s >= count || !active[s]) return;
      active[s] = false;
      const left = active.filter(Boolean).length;
      if (left <= 1) {
        const win = active.findIndex(Boolean);
        over = { winner: win, text: win >= 0 ? `${nameOf(win)} 获胜，${nameOf(s)} 已认输` : '对局结束',
          reason: nameOf(s) + ' 认输' };
      } else if (turn === s) turn = nextActive(s);
      selected = -1; legalForSelected = [];
      draw(); notifyState();
      if (over) { Sound.win(); opts.onOver && opts.onOver(over); }
      else scheduleAI();
    }

    function finish() {
      // 跳棋以全部棋子抵达目标区或认输结束，此处仅用于统一接口
      let bestS = -1, bestDone = -1;
      for (let s = 0; s < count; s++) {
        if (!active[s]) continue;
        const d = goalOf(points[s]).filter(id => board[id] === s + 1).length;
        if (d > bestDone) { bestDone = d; bestS = s; }
      }
      if (bestS >= 0) {
        over = { winner: bestS, text: `提前终局：${nameOf(bestS)} 推进 ${bestDone}/10 颗`, reason: '手动终局' };
        draw(); notifyState(); opts.onOver && opts.onOver(over);
      }
    }

    function getSnapshot() {
      return {
        board: board.slice(), turn, active: active.slice(), over,
        lastMove: lastMove ? { from: lastMove.from, path: lastMove.path.slice(), side: lastMove.side } : null,
        history: history.map(h => ({ side: h.side, move: { from: h.move.from, path: h.move.path.slice(), jumps: h.move.jumps } }))
      };
    }
    function loadSnapshot(s) {
      if (!s || !Array.isArray(s.board) || s.board.length !== N) return false;
      board = s.board.slice();
      turn = Number(s.turn) || 0;
      active = Array.isArray(s.active) && s.active.length === count ? s.active.slice() : Array(count).fill(true);
      over = s.over || null;
      lastMove = s.lastMove || null;
      history = (s.history || []).map(h => ({ side: h.side, move: { from: h.move.from, path: (h.move.path || []).slice(), jumps: h.move.jumps || 0 } }));
      selected = -1; legalForSelected = []; hintMove = null;
      draw(); notifyState();
      if (over) opts.onOver && opts.onOver(over);
      return true;
    }

    notifyState();

    return {
      size: count, playerCount: count, points: points.slice(),
      apply: placeMove, getState, getHistory: () => getState().history,
      canInteract, undo, hint, resign, finish,
      getRule: () => rule,
      setRule(r) { rule = r === 'adjacent' ? 'adjacent' : 'seesaw'; selected = -1; legalForSelected = []; hintMove = null; draw(); },
      setDifficulty(d) { diff = d; },
      setNames(arr) { if (Array.isArray(arr)) { seatNames = arr.slice(); notifyState(); } },
      getSnapshot, loadSnapshot,
      destroy() { destroyed = true; if (aiTimer) clearTimeout(aiTimer); ro.disconnect(); canvas.remove(); }
    };
  }

  global.Games = global.Games || {};
  global.Games.jump = create;
})(window);
