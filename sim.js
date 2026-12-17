#!/usr/bin/env node
/* 酒詭對飲：聰明玩家模擬器
 * 用法：node sim.js [index.html 路徑] [局數] [腦霧 5 秒能把玩家醉意點掉幾下]
 * 直接讀取網站裡的規則引擎，所以改了數值後重跑就會反映。
 * 聰明玩家只用「看得到的資訊」：候補有哪幾款、已公開的杯子，不會偷看酒杯。 */
const fs = require('fs');
function load(file) {
  const s = fs.readFileSync(file, 'utf8'), a = s.indexOf('const CARD_ORDER'), b = s.indexOf('/* ===== 介面 ===== */');
  if (a < 0 || b < 0) throw Error('找不到規則引擎');
  return new Function(s.slice(a, b) + ';return {E,CARDS,CARD_ORDER,TRICKS,FINALES,DODGE}')();
}
/* 可調的個性：dealer＝灌莊家的重視度、risk＝怕醉的程度、card＝捨不得用牌的程度 */
const DEF = { dealer: 80, risk: 70, card: 1.8, taps: 8, aim: null };   // aim：轉盤停在想要顏色的機率 [醉意 ≤25%, ≤50%, ≤75%, >75%]，null＝純運氣 50%
const COST = { inspect: 0.6, bothHands: 1, demonBlessing: 3, chaosBell: 2, pukeKiss: 5, brainFog: 6, heavenCard: 1.2, contract: 1.5, demonFluid: 3, immolate: 1.5, headrush: 0.8 };
const KEEP = ['headrush', 'bothHands', 'chaosBell', 'inspect', 'heavenCard', 'immolate', 'contract', 'demonBlessing', 'demonFluid', 'brainFog', 'pukeKiss'];   // 由便宜到珍貴

function makeBot({ E, DODGE }, W) {
  const aimOf = g => { const r = g.P.cur / Math.max(1, g.P.cap); return W.aim ? W.aim[r <= 0.25 ? 0 : r <= 0.5 ? 1 : r <= 0.75 ? 2 : 3] : 0.5; };
  /* 依公開資訊列出所有可能的酒杯排列 */
  function worlds(g) {
    const R = g.R, left = R.pool.slice(), res = [], seen = new Set();
    const known = R.cups.map(c => c.shown || c.bless > 0);
    const orig = c => c.was ? (c.was.known ? c.was.d : null) : c.d;   // 被罪裁之秤換掉、原本沒公開的酒仍是未知
    R.cups.forEach((c, i) => { if (known[i] && orig(c)) left.splice(left.indexOf(orig(c)), 1); });
    const rec = (i, cur, rest) => {
      if (i === R.cups.length) { const k = cur.join(); if (!seen.has(k)) { seen.add(k); res.push(cur.slice()); } return; }
      const c = R.cups[i];
      if (known[i] && orig(c)) return rec(i + 1, cur.concat(c.d), rest);
      if (known[i]) { rest.forEach((d, j) => rec(i + 1, cur.concat(c.d), rest.filter((_, k) => k !== j))); return; }
      rest.forEach((d, j) => rec(i + 1, cur.concat(d), rest.filter((_, k) => k !== j)));
    };
    rec(0, [], left);
    return res;
  }
  function utility(g, dp, dd, pc) {
    const P = g.P, D = g.D, np = Math.max(0, pc + dp), nd = Math.max(0, D.cur + dd);
    const loss = np > P.cap ? 1 - (g.done.requiem ? 0 : E.finaleOdds('requiem', np - P.fin) / 100) : 0;
    let win = 0;
    if (nd > D.cap && E.dealerFinaleOdds) win = 1 - E.dealerFinaleOdds(g, nd) / 100;
    else if (nd > D.cap) { const f = g.finalCup ? 'hellfire' : 'lament'; win = 1 - (g.hellfire || g.done[f] ? 0 : E.finaleOdds(f, nd - D.fin) / 100); }
    const r = Math.min(1, np / Math.max(1, P.cap));
    return 100 * win * (1 - loss / 2) - 100 * loss * (1 - win / 2) + W.dealer * (Math.min(nd, D.cap) - D.cur) / D.cap - W.risk * r * r;
  }
  const combos = (a, n) => n === 1 ? a.map(x => [x]) : a.flatMap((x, i) => a.slice(i + 1).map(y => [x, y]));
  const usable = (g, id) => g.hand.includes(id) && !E.cardError(g, id);
  const price = (g, id) => W.card * COST[id] + E.cardCost(g) / 60;
  /* 在目前資訊下，最好的收尾方式（雙手／鈴／嘔吐之吻／腦霧的組合與選杯） */
  function finish(g, ws, bless, skip = -1) {   // skip：假設這杯被賣身契保留
    const R = g.R, open = E.openCups(g).filter(i => i !== skip), must = E.keptCup(g), fluid = d => (d === 'kept' ? R.kept.src : E.drink(g, d).card) === 'demonFluid', kinds = [null, 'bothHands', 'chaosBell', 'pukeKiss', 'immolate', 'headrush'].filter(k => !k || (usable(g, k) && skip < 0));
    let best = { v: -1e9 };
    for (const fog of R.fog ? [false] : usable(g, 'brainFog') ? [false, true] : [false]) {
      const off = fog && !g.hellfire || R.cancelled, m = off ? 1 : E.mult(g), cap = E.concCap(g);
      const rev = !off && E.has(g, 'reversal'), pc = fog ? Math.max(0, g.P.cur - W.taps) : g.P.cur;
      const base = (!off && E.has(g, 'hangover') ? 3 : 0) + (g.hellfire ? 1 : 0) + E.sealUp(g);
      const C = ws.map(w => w.map((d, i) => Math.max(-99, Math.min(cap, E.trickConc(g, d, m) * bless[i]))));
      for (const k of kinds) {
        const n = k === 'immolate' ? open.length : k === 'bothHands' ? 2 : R.playerN;
        if (open.length < n) continue;
        let cost = (fog ? price(g, 'brainFog') : 0) + (k ? price(g, k) : 0);
        if (k === 'pukeKiss') cost += g.hand.filter(c => c !== 'pukeKiss').reduce((s, c) => s + W.card * COST[c] * 0.7, 0) + W.card * 2;
        for (const picks of k === 'immolate' ? [open] : combos(open, n)) {
          if (must >= 0 && !picks.includes(must)) continue;
          const rest = open.filter(i => !picks.includes(i)), dn = k === 'chaosBell' ? [1, 2] : [1];
          let v = 0;
          for (const want of dn) {
            const need = Math.min(want - R.grabbed.length, rest.length);
            const opts = need <= 0 ? [[]] : need >= rest.length ? [rest] : combos(rest, need);
            const val = o => {
              let t = 0;
              for (let x = 0; x < C.length; x++) {
                const c = C[x]; let p = 0, d = 0, own = 0; for (const i of picks) { p += c[i]; if (k === 'pukeKiss' && fluid(ws[x][i])) own += c[i]; } for (const i of R.grabbed) d += c[i]; for (const i of o) d += c[i];
                const U = (a, b) => utility(g, a + base, rev ? -b : b, pc);
                if (k === 'pukeKiss') { const q = DODGE[E.band(g)]; t += q ? q.p * U(E.calmed(g, Math.min(p, q.conc)), d) + (1 - q.p) * U(E.calmed(g, own), d + p - own) : U(E.calmed(g, own), d + p - own); }
                else if (k === 'immolate') { const q = utility(g, E.calmed(g, p) + base, (rev ? -d : d) + 3, pc), r = utility(g, E.calmed(g, p - Math.max(0, Math.round(p / 3))) + base, (rev ? -d : d) + 3, pc); t += (q + r) / 2 + 4; }   // 多拿幾張牌
                else if (k === 'bothHands') t += 0.33 * U(E.calmed(g, Math.trunc(p / 2)), d) + 0.67 * U(E.calmed(g, p), d);
                else t += U(E.calmed(g, p), d);
              }
              return t / C.length;
            };
            const vs = opts.map(val);
            v += ((R.fog || fog) ? Math.max(...vs) : vs.reduce((a, b) => a + b, 0) / vs.length) / dn.length;
          }
          if (k === 'headrush') v += 2.2;   // 下回合有一杯淡的，還可能拿到查驗
          v -= cost;
          if (v > best.v) best = { v, k, fog, picks };
        }
      }
    }
    return best;
  }
  /* 公開第 i 杯後的期望值 */
  function reveal(g, ws, bless, i) {
    const by = {}; ws.forEach(w => (by[w[i]] = by[w[i]] || []).push(w));
    return Object.values(by).reduce((s, l) => s + l.length / ws.length * finish(g, l, bless).v, 0);
  }
  return {
    /** 決定下一步：{use, cup} 或 {end: 收尾} */
    next(g) {
      const R = g.R, ws = worlds(g), bl = R.cups.map(E.cupMul), fin = finish(g, ws, bl), open = E.openCups(g);
      let best = { v: fin.v + 0.05, end: fin };
      if (ws.length > 1 && usable(g, 'inspect')) for (const i of open.filter(i => !R.cups[i].shown)) {
        const v = reveal(g, ws, bl, i) - price(g, 'inspect'); if (v > best.v) best = { v, use: 'inspect', cup: i };
      }
      if (usable(g, 'demonBlessing')) {
        const n = Math.min(3, g.hand.filter(c => c === 'demonBlessing').length);
        for (const i of open) for (let k = 1; k <= n; k++) {
          if (E.cardCost(g) * k > g.coins) break;
          const b = bl.slice(); b[i] *= Math.pow(E.blessMul(g), k);
          const v = reveal(g, ws, b, i) - k * price(g, 'demonBlessing'); if (v > best.v) best = { v, use: 'demonBlessing', cup: i };
        }
      }
      if (usable(g, 'heavenCard')) for (const i of open) {
        const as = d => finish(g, ws.map(w => w.map((x, k) => k === i ? d : x)), bl).v;
        const w = as('water'), h = as('spirit'), q = aimOf(g), v = q * Math.max(w, h) + (1 - q) * Math.min(w, h) - price(g, 'heavenCard');
        if (v > best.v) best = { v, use: 'heavenCard', cup: i, water: (w >= h) === (Math.random() < q) };
      }
      if (usable(g, 'contract')) for (const i of open) {   // 保留：少一杯風險，下回合多一張牌與低濃度的酒
        const rest = open.filter(x => x !== i), need = Math.max(0, R.dealerN - R.grabbed.length), o = need ? rest.map(x => [x]) : [[]], rev = E.has(g, 'reversal'), base = (E.has(g, 'hangover') ? 3 : 0) + (g.hellfire ? 1 : 0) + E.sealUp(g);
        const vs = o.map(q => ws.reduce((s, w) => { const d = [...R.grabbed, ...q].reduce((a, x) => a + E.conc(g, w[x], bl[x]), 0); return s + utility(g, base, rev ? -d : d, g.P.cur); }, 0) / ws.length);
        const v = (R.fog ? Math.max(...vs) : vs.reduce((a, b) => a + b, 0) / vs.length) + 1 - price(g, 'contract'); if (v > best.v) best = { v, use: 'contract', cup: i };
      }
      if (best.end && usable(g, 'demonFluid') && !g.hellfire && E.ratio(g) > 0.5) best = { use: 'demonFluid' };
      /* 先查驗再決定要不要祝福：手上有祝福時，把烈酒找出來更值錢 */
      if (best.end && ws.length > 1 && usable(g, 'inspect') && usable(g, 'demonBlessing') && g.hand.some(c => ['bothHands', 'chaosBell', 'pukeKiss', 'brainFog'].includes(c)))
        best = { use: 'inspect', cup: open.find(i => !R.cups[i].shown) };
      return best;
    },
    finish: g => finish(g, worlds(g), g.R.cups.map(E.cupMul)),
    dealerPick(g, opts, n) {   // 腦霧：替莊家挑杯
      const rev = E.has(g, 'reversal'), ws = worlds(g), avg = i => ws.reduce((s, w) => s + E.conc(g, w[i], E.cupMul(g.R.cups[i])), 0) / ws.length;
      return opts.slice().sort((a, b) => (avg(b) - avg(a)) * (rev ? -1 : 1)).slice(0, n);
    },
    badTrick(g, t) {
      const h = g.hand, power = h.includes('pukeKiss') || (h.includes('demonBlessing') && h.includes('bothHands')), tight = g.P.cur / g.P.cap > 0.6;
      return { challenger: 5, reversal: 4, hangover: 3, hellTax: h.length > 2 ? 3 : 1, lock: h.length > 2 ? 3 : 1, wild: h.length > 3 ? 2 : 0, whisper: 5,
        finalCup: 2, arrogance: power ? 0 : tight ? 5 : 2, double: power ? 0 : tight ? 4 : 1, triple: power ? 0 : tight ? 5 : 2, sober: 0, heavenHell: 0 }[t] || 0;
    }
  };
}
function play(X, W) {
  const { E } = X, B = makeBot(X, W), g = E.newGame(E.defaultDrinks()), st = { combo: {}, wild: 0, wildNormal: 0, fin: {} };
  const think = E.int(5, 20);   // 玩家每回合思考秒數，決定會不會被搶杯
  for (let step = 0; g.phase !== 'over'; step++) {
    if (step > 20000 || g.round > 400) return { g, st, stuck: true };
    const R = g.R, need = (ok, m) => { if (!ok) throw Error(m + '｜' + g.phase); };
    switch (g.phase) {
      case 'finale': R.finales.forEach(f => st.fin[f] = 1); E.afterFinale(g); break;
      case 'requiem': need(E.confirmRequiem(g, { demonBlessing: 1, pukeKiss: 1, brainFog: 1 }), '鎮魂曲'); break;
      case 'discard': { const idx = g.hand.map((c, i) => i).sort((a, b) => KEEP.indexOf(g.hand[a]) - KEEP.indexOf(g.hand[b])); need(E.discard(g, idx.slice(0, g.hand.length - 7)), '丟牌'); break; }
      case 'pool': {
        const safe = () => R.pool.some(d => E.conc(g, d) <= 2), strong = () => R.pool.some(d => E.conc(g, d) >= 5);
        const want = () => !safe() || (g.hand.includes('demonBlessing') && !strong());
        while (want() && E.rerollCost(g) <= Math.min(g.coins, g.P.cur / g.P.cap > 0.6 ? 160 : 60)) E.reroll(g);
        E.confirmPool(g); break;
      }
      case 'trick':
        for (let t = 0; t < 6; t++) {   // 更換是整組重抽，看整組有多糟
          const bad = R.offered.reduce((a, x) => a + B.badTrick(g, x), 0) / R.offered.length, c = E.changeCost(g);
          if (bad < (c ? 2.5 : 2) || c > g.coins * 0.5) break; E.changeTricks(g);
        }
        E.acceptTricks(g); if (R.tricks.includes('wild')) { st.wild++; if (!g.hellfire && !R.finales.length) st.wildNormal++; } break;
      case 'keep': need(E.keepCard(g, g.hand.map((c, i) => i).sort((a, b) => KEEP.indexOf(g.hand[b]) - KEEP.indexOf(g.hand[a]))[0]), '保留'); break;
      case 'pour': E.startCards(g); break;
      case 'cards': {
        let blessed = 0, acts = 0;
        const grabAt = R.grab && R.grab.secs < think ? E.int(0, 2) : -1;
        const grab = () => { E.beginGrab(g); let k = 0; while (R.grabbed.length < R.dealerN) E.grabDraw(g, k++); E.endGrab(g); };
        while (g.phase === 'cards') {
          if (acts++ === grabAt && R.grab) grab();
          const a = B.next(g);
          if (a.use) { need(E.useCard(g, g.hand.indexOf(a.use), a.cup, a.water) !== null, '用牌 ' + a.use); if (a.use === 'demonBlessing') blessed++; if (a.use === 'contract') R.plan = { picks: [a.cup] }; const nm = { heavenCard: '用罪裁之秤', contract: '用賣身契', demonFluid: '用惡魔的體液' }[a.use]; if (nm) st.combo[nm] = (st.combo[nm] || 0) + 1; continue; }
          const tag = [blessed ? '祝福' : '', a.end.fog || R.fog ? '腦霧' : '', { bothHands: '雙手', chaosBell: '鈴', pukeKiss: '嘔吐之吻', immolate: '自焚', headrush: '腦門沖擊' }[a.end.k] || ''].filter(Boolean).join('＋');
          if (a.end.fog) { need(E.useCard(g, g.hand.indexOf('brainFog')) !== null, '腦霧'); g.P.cur = Math.max(0, g.P.cur - W.taps); st.combo['含腦霧'] = (st.combo['含腦霧'] || 0) + 1; R.tag = tag; }
          const again = a.end.fog ? B.finish(g) : a.end;
          if (again.k) need(E.useCard(g, g.hand.indexOf(again.k)) !== null, '收尾 ' + again.k); else E.toSelect(g);
          const key = tag || '只選杯'; st.combo[key] = (st.combo[key] || 0) + 1; R.plan = again;
        }
        break;
      }
      case 'select': need(E.pickPlayer(g, R.plan.picks), '選杯'); break;
      case 'draw': {
        if (R.fog) { for (const c of B.dealerPick(g, R.drawMap.filter(c => !R.dealerPicks.includes(c)), R.dealerN - R.dealerPicks.length)) E.draw(g, R.drawMap.indexOf(c)); }
        else while (R.dealerPicks.length < R.dealerN) E.draw(g, E.int(0, R.drawMap.length - 1));
        need(E.cheers(g), '乾杯'); break;
      }
      case 'drank': need(E.confirmDrank(g, R.playerPicks.slice(), R.dealerPicks.slice()), '回報'); break;
      case 'settle': g.P.cur = R.settle.pTo; g.D.cur = R.settle.dTo; E.finishSettle(g); break;
      default: throw Error('未知階段 ' + g.phase);
    }
  }
  return { g, st };
}
function run(file, n, W) {
  const X = load(file), o = { n, player: 0, demon: 0, tie: 0, stuck: 0, rounds: 0, wild: 0, wildNormal: 0, wildGames: 0, fin: {}, finWin: {}, combo: {} };
  for (let i = 0; i < n; i++) {
    const { g, st, stuck } = play(X, { ...DEF, ...W });
    if (stuck) { o.stuck++; continue; }
    o[g.result]++; o.rounds += g.round; o.wild += st.wild; o.wildNormal += st.wildNormal; if (st.wildNormal) o.wildGames++;
    for (const f in st.fin) { o.fin[f] = (o.fin[f] || 0) + 1; if (g.result === 'player') o.finWin[f] = (o.finWin[f] || 0) + 1; }
    for (const k in st.combo) o.combo[k] = (o.combo[k] || 0) + st.combo[k];
  }
  return o;
}
module.exports = { load, play, run, DEF };
if (require.main === module) {
  const [, , file = 'index.html', n = 2000, taps = DEF.taps] = process.argv, o = run(file, +n, { taps: +taps }), p = x => (x / o.n * 100).toFixed(1) + '%', X = load(file);
  console.log(`模擬 ${n} 局｜玩家勝 ${p(o.player)}｜莊家勝 ${p(o.demon)}｜平手 ${p(o.tie)}｜未分勝負 ${o.stuck}｜平均 ${(o.rounds / o.n).toFixed(1)} 回合`);
  console.log(`放蕩不羈：每局 ${(o.wild / o.n).toFixed(2)} 次，一般回合 ${(o.wildNormal / o.n).toFixed(2)} 次，${p(o.wildGames)} 的對局在一般回合遇過`);
  for (const f in o.fin) console.log(`${X.FINALES[f].name}：${p(o.fin[f])} 的對局觸發，觸發後玩家勝 ${((o.finWin[f] || 0) / o.fin[f] * 100).toFixed(1)}%`);
  console.log('每局各套路使用次數：'); Object.entries(o.combo).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  ${k}：${(v / o.n).toFixed(2)}`));
}
