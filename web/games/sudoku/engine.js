/* 数独 · 唯一解随机生成 · 三档难度 · 双人同题竞速 / 陪练竞速 */
(function (global) {
  const HOLES = [30, 42, 52];
  const RIVAL_SPEED = [11000, 4500, 2200]; // 陪练每格毫秒
  const shuffle = arr => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };
  const clone = b => b.map(r => r.slice());

  function candidates(b, r, c) {
    const used = new Uint8Array(10);
    for (let i = 0; i < 9; i++) {
      used[b[r][i]] = 1; used[b[i][c]] = 1;
    }
    const br = Math.floor(r / 3) * 3, bc = Math.floor(c / 3) * 3;
    for (let i = br; i < br + 3; i++) for (let j = bc; j < bc + 3; j++) used[b[i][j]] = 1;
    const out = [];
    for (let v = 1; v <= 9; v++) if (!used[v]) out.push(v);
    return out;
  }

  function solveCount(b, limit, randomize) {
    let count = 0;
    function dfs() {
      if (count >= limit) return;
      let best = null, bestC = null;
      for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
        if (b[r][c]) continue;
        const cs = candidates(b, r, c);
        if (!cs.length) return;
        if (!best || cs.length < bestC.length) { best = [r, c]; bestC = cs; if (cs.length === 1) break; }
      }
      if (!best) { count++; return; }
      const [r, c] = best;
      const cs = randomize ? shuffle(bestC.slice()) : bestC;
      for (const v of cs) {
        b[r][c] = v; dfs(); b[r][c] = 0;
        if (count >= limit) return;
      }
    }
    dfs();
    return count;
  }

  function fillSolution(b) {
    let best = null, bestC = null;
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      if (b[r][c]) continue;
      const cs = candidates(b, r, c);
      if (!cs.length) return false;
      if (!best || cs.length < bestC.length) { best = [r, c]; bestC = cs; if (cs.length === 1) break; }
    }
    if (!best) return true; // 填满，保留解
    const [r, c] = best;
    for (const v of shuffle(bestC.slice())) {
      b[r][c] = v;
      if (fillSolution(b)) return true;
    }
    b[r][c] = 0;
    return false;
  }

  function generateSolved() {
    const b = Array.from({ length: 9 }, () => new Array(9).fill(0));
    const nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    let k = 0;
    for (const box of [0, 4, 8]) {
      const br = Math.floor(box / 3) * 3, bc = (box % 3) * 3;
      for (let r = br; r < br + 3; r++) for (let c = bc; c < bc + 3; c++) b[r][c] = nums[k++];
    }
    fillSolution(b);
    return b;
  }

  function makePuzzle(difficulty) {
    const solution = generateSolved();
    const puzzle = clone(solution);
    const target = HOLES[difficulty - 1] || 30;
    const positions = shuffle(Array.from({ length: 81 }, (_, i) => i));
    let removed = 0;
    for (const p of positions) {
      if (removed >= target) break;
      const r = Math.floor(p / 9), c = p % 9;
      const bak = puzzle[r][c];
      puzzle[r][c] = 0;
      if (solveCount(clone(puzzle), 2, false) === 1) removed++;
      else puzzle[r][c] = bak;
    }
    return { puzzle, solution, holes: removed };
  }

  function create(opts) {
    const { container, mode, seat, difficulty } = opts;
    let diff = difficulty || 1;
    let puzzle = null, solution = null, values = null, pencils = null;
    let rival = null, selected = null, pencilMode = false, over = null, turn = 0;
    let hints = 0, history = [], aiTimer = null, genTimer = null, destroyed = false;
    let aiFilled = 0, aiDone = 0;

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;margin:auto;';
    const grid = document.createElement('div');
    grid.className = 'sudoku-grid';
    const pad = document.createElement('div');
    pad.className = 'sudoku-pad';
    wrap.appendChild(grid); wrap.appendChild(pad);
    container.appendChild(wrap);

    const cells = [];
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      const el = document.createElement('div');
      el.className = 'sudoku-cell' + (c === 2 || c === 5 ? ' bold-right' : '') + (r === 2 || r === 5 ? ' bold-bottom' : '');
      el.dataset.r = r; el.dataset.c = c;
      grid.appendChild(el); cells.push(el);
    }
    const cellAt = (r, c) => cells[r * 9 + c];

    const numBtns = [];
    for (let v = 1; v <= 9; v++) {
      const b = document.createElement('button');
      b.textContent = v; b.dataset.v = v;
      pad.appendChild(b); numBtns.push(b);
    }
    const eraser = document.createElement('button');
    eraser.className = 'eraser'; eraser.textContent = '清除'; pad.appendChild(eraser);
    const pencilBtn = document.createElement('button');
    pencilBtn.className = 'pencil-toggle'; pencilBtn.textContent = '✎ 草稿'; pad.appendChild(pencilBtn);

    function resize() {
      const availW = container.clientWidth || 460;
      const maxed = document.body && document.body.classList.contains('board-max');
      const maxH = maxed
        ? Math.max(260, Math.min(window.innerHeight - 190, 1300))
        : Math.max(200, Math.min(window.innerHeight * 0.74 - 54, 900));
      const side = Math.max(180, Math.floor(Math.min(availW, maxH)));
      grid.style.width = side + 'px';
      grid.style.height = side + 'px';
      pad.style.width = side + 'px';
      wrap.style.width = side + 'px';
    }
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    window.addEventListener('resize', resize);
    resize();

    const localSide = () => mode === 'ai' ? 0 : (mode === 'local' ? 0 : (seat === 0 ? 0 : 1));
    function getHistory() { return history.slice(); }
    function notifyState() {
      let filled = 0;
      if (values) for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (values[r][c]) filled++;
      const rivalCount = rival ? rival.reduce((s, row) => s + row.reduce((t, v) => t + (v ? 1 : 0), 0), 0) : 0;
      opts.onState && opts.onState({
        turn, over: over, sideNames: mode === 'ai' ? ['你', '陪练'] : ['你', '对手'],
        history: getHistory(),
        extra: {
          filled, rivalCount, hints,
          aiProgress: mode === 'ai' ? Math.min(81, aiDone) : 0,
          rivalProgress: rivalCount,
          total: 81
        }
      });
    }
    function finish(result, reason) {
      if (over) return;
      over = result;
      if (aiTimer) clearTimeout(aiTimer);
      Sound[result.winner === localSide() ? 'win' : 'lose']();
      opts.onOver && opts.onOver({ ...result, reason });
      notifyState();
    }

    function render() {
      if (!values) {
        cells.forEach(el => { el.textContent = ''; el.className = el.className.replace(/ (given|selected|peer|same-num|error|rival)/g, ''); });
        return;
      }
      const sv = selected ? values[selected[0]][selected[1]] : 0;
      for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
        const el = cellAt(r, c);
        const given = !!puzzle[r][c], v = values[r][c];
        let cls = 'sudoku-cell' + (c === 2 || c === 5 ? ' bold-right' : '') + (r === 2 || r === 5 ? ' bold-bottom' : '');
        if (given) cls += ' given';
        if (selected && selected[0] === r && selected[1] === c) cls += ' selected';
        else if (selected && (selected[0] === r || selected[1] === c || (Math.floor(selected[0] / 3) === Math.floor(r / 3) && Math.floor(selected[1] / 3) === Math.floor(c / 3)))) cls += ' peer';
        if (sv && v === sv && !given) cls += ' same-num';
        if (v && solution && v !== solution[r][c] && !given) cls += ' error';
        if (rival && rival[r][c] && !given) cls += ' rival';
        el.className = cls;
        el.textContent = v ? String(v) : '';
        const pc = !v && !given && pencils[r][c] ? pencils[r][c] : null;
        const old = el.querySelector('.pencil');
        if (old) old.remove();
        if (pc) {
          const box = document.createElement('div'); box.className = 'pencil';
          for (let n = 1; n <= 9; n++) {
            const s = document.createElement('span'); s.textContent = pc.has(n) ? n : ''; box.appendChild(s);
          }
          el.appendChild(box);
        }
      }
    }

    function start(data) {
      if (genTimer) clearTimeout(genTimer);
      if (aiTimer) clearTimeout(aiTimer);
      if (data && data.puzzle && data.solution) {
        puzzle = clone(data.puzzle); solution = clone(data.solution);
      } else {
        const p = makePuzzle(diff);
        puzzle = p.puzzle; solution = p.solution;
      }
      values = clone(puzzle);
      pencils = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => new Set()));
      rival = Array.from({ length: 9 }, () => new Array(9).fill(0));
      selected = null; over = null; hints = 0; history = [];
      aiDone = 0;
      const givens = puzzle.flat().filter(Boolean).length;
      aiDone = givens;
      render(); notifyState();
      if (mode === 'ai') scheduleRival();
      if (opts.onPuzzleReady) opts.onPuzzleReady(getPuzzle());
    }

    function scheduleRival() {
      if (destroyed || over || mode !== 'ai') return;
      aiTimer = setTimeout(() => {
        if (destroyed || over) return;
        const blanks = [];
        for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (!puzzle[r][c] && !rival[r][c]) blanks.push([r, c]);
        if (!blanks.length) return;
        const [r, c] = blanks[Math.floor(Math.random() * blanks.length)];
        rival[r][c] = solution[r][c]; // 陪练独立进度，以蓝点显示
        aiDone++; render(); notifyState();
        if (aiDone >= 81) finish({ winner: 1, text: '陪练已完成填数，再来一局？' }, '竞速落败');
        else scheduleRival();
      }, RIVAL_SPEED[diff - 1] * (0.75 + Math.random() * 0.5));
    }

    function input(r, c, v) {
      if (over || !values || puzzle[r][c]) return false;
      const old = values[r][c];
      if (v === 0 || old === v) {
        values[r][c] = 0;
        if (old !== v) {
          history.push({ r, c, v: 0 });
          if (mode === 'online') opts.onMove && opts.onMove({ r, c, v: 0 }, { notation: `清 ${r + 1},${c + 1}`, side: localSide() });
        }
        render(); notifyState(); return true;
      }
      if (pencilMode) {
        const s = pencils[r][c];
        if (s.has(v)) s.delete(v); else s.add(v);
        Sound.click(); render(); return true;
      }
      values[r][c] = v;
      history.push({ r, c, v });
      Sound[v === solution[r][c] ? 'stone' : 'error']();
      render(); notifyState();
      if (mode === 'online') opts.onMove && opts.onMove({ r, c, v }, { notation: `${r + 1}行${c + 1}列=${v}`, side: localSide() });
      if (solution && values.every((row, i) => row.every((val, j) => val === solution[i][j]))) {
        finish({ winner: localSide(), text: `完美解盘！用时填 ${history.length} 次${hints ? '，提示 ' + hints + ' 次' : ''}` }, '率先完成');
      }
      return true;
    }

    cells.forEach((el, idx) => {
      el.addEventListener('click', () => {
        if (over || !values) return;
        selected = [Math.floor(idx / 9), idx % 9];
        render();
      });
    });
    numBtns.forEach(b => b.addEventListener('click', () => {
      if (selected) input(selected[0], selected[1], Number(b.dataset.v));
    }));
    eraser.addEventListener('click', () => { if (selected) input(selected[0], selected[1], 0); });
    pencilBtn.addEventListener('click', () => {
      pencilMode = !pencilMode;
      pencilBtn.classList.toggle('active', pencilMode);
    });
    document.addEventListener('keydown', keyHandler);
    function keyHandler(e) {
      if (destroyed || document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      if (!selected || over || !values) return;
      const [r, c] = selected;
      if (e.key >= '1' && e.key <= '9') { input(r, c, Number(e.key)); e.preventDefault(); }
      else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') { input(r, c, 0); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { selected = [Math.max(0, r - 1), c]; render(); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { selected = [Math.min(8, r + 1), c]; render(); e.preventDefault(); }
      else if (e.key === 'ArrowLeft') { selected = [r, Math.max(0, c - 1)]; render(); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { selected = [r, Math.min(8, c + 1)]; render(); e.preventDefault(); }
    }

    function canInteract() { return !over && !!values; }

    // 首次异步生成避免阻塞首屏
    genTimer = setTimeout(() => start(opts.puzzle || null), 20);

    return {
      apply(move, remote) {
        if (!values) return false;
        if (remote) {
          if (rival && !puzzle[move.r][move.c]) {
            rival[move.r][move.c] = move.v || 0;
            render(); notifyState();
            // 若对手已正确填满所有非给定格
            const done = solution.every((row, r) => row.every((v, c) =>
              puzzle[r][c] ? true : (rival[r][c] === v)));
            if (done && !over) finish({ winner: 1 - localSide(), text: '对手率先完成解盘' }, '对手完成');
          }
          return true;
        }
        return input(move.r, move.c, move.v);
      },
      canInteract, ai() { scheduleRival(); },
      undo() {
        if (over || !history.length) return false;
        const last = history.pop();
        values[last.r][last.c] = 0;
        render(); notifyState(); return true;
      },
      hint() {
        if (over || !solution) return null;
        let [r, c] = selected || [-1, -1];
        if (r < 0 || puzzle[r][c] || values[r][c] === solution[r][c]) {
          const blank = [];
          for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) if (!puzzle[i][j] && values[i][j] !== solution[i][j]) blank.push([i, j]);
          if (!blank.length) return null;
          [r, c] = blank[Math.floor(Math.random() * blank.length)];
          selected = [r, c];
        }
        hints++;
        input(r, c, solution[r][c]);
        Sound.hint();
        return `${r + 1}行${c + 1}列 = ${solution[r][c]}`;
      },
      resign() { if (!over) finish({ winner: 1 - localSide(), text: '对手认输' }, '认输'); },
      getHistory,
      getPuzzle: () => puzzle ? { puzzle: clone(puzzle), solution: clone(solution) } : null,
      getState: () => ({ puzzle, solution, values, rival, history, over, hints }),
      loadState(s) {
        if (!s || !s.puzzle) return;
        puzzle = clone(s.puzzle); solution = clone(s.solution);
        values = clone(s.values || puzzle);
        rival = s.rival ? clone(s.rival) : Array.from({ length: 9 }, () => new Array(9).fill(0));
        pencils = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => new Set()));
        history = s.history || []; over = s.over || null; hints = s.hints || 0;
        render(); notifyState();
      },
      setDifficulty(d) { diff = d; },
      reset(newDiff) {
        if (newDiff) diff = newDiff;
        if (aiTimer) clearTimeout(aiTimer);
        start(null);
      },
      destroy() {
        destroyed = true;
        if (aiTimer) clearTimeout(aiTimer);
        if (genTimer) clearTimeout(genTimer);
        document.removeEventListener('keydown', keyHandler);
        window.removeEventListener('resize', resize);
        ro.disconnect();
        wrap.remove();
      }
    };
  }

  global.Games = global.Games || {};
  global.Games.sudoku = create;
})(window);
