// Overworld: tile movement for up to 4 local players, NPCs, warps, encounters, trainer sight, online peers.
import { drawSeason, drawEraTint, season } from './time.js';
import { G, PLAYER_COLORS, lookOf } from './state.js';
import { view } from '../core/view.js';
import { getMap, resolveWarp } from './maps.js';
import { input } from '../core/input.js';
import { audio } from '../core/audio.js';
import { monsterCanvas } from '../core/sprites.js';
import { tileAtlas, personSheet, personPalette, DIR_ROW, SOLID, T, drawBuilding, drawObject, BIOMES } from '../core/sprites.js';
import { TYPES } from '../content/types.js';
import { bakeMap, tallTree, drawShore, drawLighting, dayPhase, ANIMATED } from '../core/scenery.js';
import { hash, R, clamp } from '../core/rng.js';
import { ui } from './ui.js';

const TS = 16;
const DX = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const PEOPLE = new Set(['quest', 'kid', 'hostage', 'bartender', 'sheriff', 'cocoa', 'cablecar', 'milk', 'spring', 'vr', 'skater', 'mallshop', 'stylist', 'rideop', 'mascot', 'teacher', 'arcadehost', 'keeper', 'seasonal', 'npc', 'guardian', 'prof', 'nurse', 'clerk', 'trainer', 'leader', 'guard', 'researcher', 'labkeeper', 'gymguide', 'gifter', 'elite', 'champion']);

// A player's look: their saved wardrobe choices (p.look), falling back to the original per-player defaults.
export function playerPalette(p, i) {
  const L = p.look || {};
  return personPalette(hash(p.name + i), { shirt: L.shirt || p.color, hair: L.hair || ['#2a1f1a', '#c07a30', '#30304a', '#a03030'][i % 4], hat: L.hat !== undefined ? L.hat : shadeHat(p.color), long: L.hairStyle ? L.hairStyle === 'long' : i % 2 === 1, skin: L.skin, pants: L.pants, hairStyle: L.hairStyle, outfit: L.outfit });
}
export function refreshPlayerSheets() { const w = G.world; if (!w || !w.lp) return; w.lp.forEach((lp) => { const p = G.save.players[lp.i]; if (p) lp.sheet = personSheet(playerPalette(p, lp.i)); }); }
export class World {
  puff(x, y, col) { for (let i = 0; i < 22; i++) { const a = Math.random() * 6.28, v = 20 + Math.random() * 50; this.fx.push({ x: x * 16 + 8, y: y * 16 + 8, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, life: 0.5 + Math.random() * 0.4, c: Math.random() < 0.4 ? '#ffffff' : col }); } }
  constructor() { this.fx = []; this.t = 0; this.cam = { x: 0, y: 0 }; this.lp = []; this.objs = []; this.noEnc = 0; this.bumpT = 0; this.peerDraw = {}; }
  chapter() { const c = this.map?.ci; return c === 'final' ? 'final' : c ?? 0; }
  load(mapId, spots) {
    const W = G.W, S = G.save; const m = getMap(W, mapId); this.map = m; S.map = mapId;
    // field-skill obstacles: restore, then remove the ones this save has already cleared
    if (m.obstacles) { const done = new Set((S.cleared && S.cleared[mapId]) || []); for (const [x, y, t, under] of m.obstacles) m.set(x, y, done.has(x + ',' + y) ? under : t); }
    this.objs = m.objs.map((o, i) => ({ ...o, ox: o.x, oy: o.y, px: o.x * TS, py: o.y * TS, i, wt: 1 + R() * 3, sheet: PEOPLE.has(o.kind) ? personSheet(this.palFor(o, i)) : null }));
    this.lp = S.players.map((p, i) => { const s = (spots && spots[i]) || S.pos[i] || S.pos[0]; return { i, x: s.x, y: s.y, px: s.x * TS, py: s.y * TS, dir: s.dir || 'down', moving: false, sheet: personSheet(playerPalette(p, i)) }; });
    // never spawn inside a wall (e.g. after a layout change)
    for (const p of this.lp) if (this.solid(p.x, p.y) && m.get(p.x, p.y) !== T.WATER && !m.warps.some((w) => w.x === p.x && w.y === p.y)) { let best = null; for (let r = 1; r < 8 && !best; r++) for (let dy = -r; dy <= r && !best; dy++) for (let dx = -r; dx <= r && !best; dx++) if (!this.solid(p.x + dx, p.y + dy) && !m.warps.some((w) => w.x === p.x + dx && w.y === p.y + dy)) best = [p.x + dx, p.y + dy]; if (best) { [p.x, p.y] = best; p.px = p.x * 16; p.py = p.y * 16; } }
    for (const p of this.lp) p.surf = m.get(p.x, p.y) === T.WATER;
    // spread co-op players who would overlap
    const taken = new Set();
    for (const p of this.lp) {
      let k = p.x + ',' + p.y;
      if (taken.has(k)) { for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [2, 0], [-2, 0], [1, -1], [-1, -1]]) { const x = p.x + ox, y = p.y + oy; if (!taken.has(x + ',' + y) && !this.solid(x, y) && !m.warps.some((w) => w.x === x && w.y === y)) { p.x = x; p.y = y; p.px = x * 16; p.py = y * 16; break; } } k = p.x + ',' + p.y; }
      taken.add(k);
    }
    this.initFollower();
    this.rebake();
    this.savePos();
    this.snapCam();
    audio.play(m.musicKey, m.musicKey, m.music);
    G.net?.sendPos?.();
  }
  rebake() { const m = this.map; const B = BIOMES[m.biome] ? m.biome : 'meadow'; const gymCol = m.cityIdx !== undefined ? TYPES[G.W.cities[m.cityIdx].type].color : '#c04848'; this.bake = bakeMap(m, m.kind === 'interior' ? 'interior' : B, m.kind === 'interior', gymCol); }
  palFor(o, i) {
    const base = { ...(o.pal || {}) };
    if (o.kind === 'leader') { const ty = G.W.cities[o.ci].type; base.shirt = TYPES[ty].color; base.hat = null; base.coat = false; }
    if (o.kind === 'elite') base.shirt = TYPES[o.type]?.color;
    if (o.kind === 'champion') { base.shirt = '#ffd23f'; base.hair = '#e0e0f0'; base.coat = true; }
    if (o.kind === 'trainer' || o.kind === 'guard') base.hat = base.hat ?? (o.kind === 'guard' ? '#305070' : undefined);
    return personPalette(hash(this.map.id + i + (o.name || '')), base);
  }
  // ---- partner Hakma that walks one tile behind player 1 (like the yellow mouse in a certain classic)
  followMon() { const s = G.save; if (!s || !s.follower) return null; return s.players[0]?.party.find((m) => m.uid === s.follower) || null; }
  initFollower() {
    const p = this.lp[0]; const mon = this.followMon(); if (!p || !mon) { this.fol = null; return; }
    const bx = p.x - DX[p.dir][0], by = p.y - DX[p.dir][1];
    const ok = !this.solid(bx, by) && !this.map.warps.some((w) => w.x === bx && w.y === by);
    const x = ok ? bx : p.x, y = ok ? by : p.y;
    this.fol = { x, y, fx: x, fy: y, px: x * TS, py: y * TS, dir: p.dir, moving: false, mt: 0, stepT: 0.18, uid: mon.uid, emote: null, emoteT: 0 };
  }
  followStep(p) {
    const f = this.fol; if (!f || p.i !== 0) return;
    if (!this.followMon() || this.followMon().uid !== f.uid) { this.initFollower(); return; }
    f.px = f.x * TS; f.py = f.y * TS;
    if (f.x === p.fx && f.y === p.fy) return;
    const dx = p.fx - f.x, dy = p.fy - f.y;
    if (Math.abs(dx) + Math.abs(dy) > 1) { f.x = f.fx = p.fx; f.y = f.fy = p.fy; f.px = f.x * TS; f.py = f.y * TS; f.dir = p.dir; return; }
    f.dir = dx > 0 ? 'right' : dx < 0 ? 'left' : dy > 0 ? 'down' : 'up';
    f.fx = f.x; f.fy = f.y; f.x = p.fx; f.y = p.fy; f.mt = 0; f.moving = true; f.stepT = p.stepT;
  }
  petFx() { const f = this.fol; if (!f) return; f.hopT = 0.9; this.hearts = Array.from({ length: 6 }, (_, i) => ({ x: f.px + 8 + (Math.random() - 0.5) * 14, y: f.py, vy: -18 - Math.random() * 14, t: 1.2 + i * 0.08 })); }
  emote(txt, t = 1.6) { if (this.fol) { this.fol.emote = txt; this.fol.emoteT = t; } }
  savePos() { G.save.pos = this.lp.map((p) => ({ x: p.x, y: p.y, dir: p.dir })); }
  visible(o) {
    const S = G.save;
    if ((o.kind === 'item' || o.kind === 'note') && S.taken[o.key]) return false;
    if (o.kind === 'elite' && S.flags['elite' + o.idx]) return false;
    if (o.kind === 'starter' && S.flags.starter) return false;
    if (o.kind === 'legend' && S.flags[o.key]) return false;
    if (o.kind === 'trainer' && o.key && /^mob\d/.test(o.key) && S.flags['mob' + o.key[3]]) return false; // the gang left once the city was saved
    return true;
  }
  // move a person one tile out of the player's way (sideways first, then forward); never onto doors, water or other people
  stepAside(o, p, d) {
    const m = this.map; const side = d === 'up' || d === 'down' ? ['left', 'right'] : ['up', 'down'];
    if (R() < 0.5) side.reverse();
    for (const dir of [...side, d]) {
      const nx = o.x + DX[dir][0], ny = o.y + DX[dir][1];
      if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h || SOLID.has(m.get(nx, ny)) || m.get(nx, ny) === T.WATER) continue;
      if (this.objAt(nx, ny) || this.lp.some((q) => q.x === nx && q.y === ny) || m.warps.some((w) => w.x === nx && w.y === ny)) continue;
      o.dir = dir; o.fx = o.x; o.fy = o.y; o.x = nx; o.y = ny; o.mt = 0; o.moving = true; if (o.ox !== undefined) { o.ox = nx; o.oy = ny; }
      return true;
    }
    return false;
  }
  objAt(x, y) { return this.objs.find((o) => this.visible(o) && o.x === x && o.y === y); }
  solid(x, y, self) {
    const m = this.map; if (x < 0 || y < 0 || x >= m.w || y >= m.h) return true;
    if (SOLID.has(m.get(x, y))) return true;
    const o = this.objAt(x, y); if (o && o !== self && !o.walkable) return true;
    return false;
  }
  snapCam() { const t = this.camTarget(); this.cam.x = t.x; this.cam.y = t.y; }
  camTarget() {
    const m = this.map; let cx = 0, cy = 0; for (const p of this.lp) { cx += p.px; cy += p.py; } cx /= this.lp.length; cy /= this.lp.length;
    let x = cx + 8 - view.w / 2, y = cy + 8 - view.h / 2;
    const mw = m.w * TS, mh = m.h * TS;
    x = mw <= view.w ? (mw - view.w) / 2 : clamp(x, 0, mw - view.w); y = mh <= view.h ? (mh - view.h) / 2 : clamp(y, 0, mh - view.h);
    return { x, y };
  }
  canControl() { return !G.busy && !ui.open && G.scene === this; }
  update(dt) {
    this.t += dt; this.bumpT -= dt;
    const S = G.save;
    for (const p of this.lp) {
      if (p.moving) {
        p.mt += dt / p.stepT;
        const k = Math.min(1, p.mt); p.px = (p.fx + (p.x - p.fx) * k) * TS; p.py = (p.fy + (p.y - p.fy) * k) * TS;
        if (k >= 1) { p.moving = false; p.px = p.x * TS; p.py = p.y * TS; this.afterStep(p); }
        continue;
      }
      if (!this.canControl()) { p.lastD = null; continue; }
      const d = input.dir(p.i);
      // tap a new direction from a standstill to pivot in place; keep holding it to walk
      if (d && d !== p.dir && !p.lastD) { p.dir = d; p.turnT = 0.14; G.net?.sendPos?.(); }
      else if (d && p.turnT > 0) p.turnT -= dt;
      else if (d) this.tryMove(p, d, input.running(p.i));
      if (!d) p.turnT = 0;
      p.lastD = d;
      if (input.pressed(p.i, 'a')) this.interact(p);
      if (input.pressed(p.i, 'start')) { G.events.openMenu(p.i); }
    }
    // partner follower
    const f = this.fol;
    if (f) { if (f.moving) { f.mt += dt / f.stepT; const k = Math.min(1, f.mt); f.px = (f.fx + (f.x - f.fx) * k) * TS; f.py = (f.fy + (f.y - f.fy) * k) * TS; if (k >= 1) { f.moving = false; f.px = f.x * TS; f.py = f.y * TS; } } if (f.emoteT > 0) f.emoteT -= dt; }
    if (f && f.hopT > 0) f.hopT -= dt;
    if (this.hearts) { for (const h of this.hearts) { h.t -= dt; h.y += h.vy * dt; h.x += Math.sin(h.t * 6) * 0.3; } this.hearts = this.hearts.filter((h) => h.t > 0); if (!this.hearts.length) this.hearts = null; }
    // NPC wander
    for (const o of this.objs) {
      if ((!o.wander && !o.moving) || !this.canControl()) continue;
      if (o.moving) { o.mt += dt / 0.3; const k = Math.min(1, o.mt); o.px = (o.fx + (o.x - o.fx) * k) * TS; o.py = (o.fy + (o.y - o.fy) * k) * TS; if (k >= 1) { o.moving = false; if (o.kind === 'trainer' && !G.busy) G.events.checkSight(this.lp); } continue; }
      if (!o.wander) continue;
      o.wt -= dt; if (o.wt > 0) continue; o.wt = 1.5 + R() * 3;
      const d = R.pick(['up', 'down', 'left', 'right']); o.dir = d; const nx = o.x + DX[d][0], ny = o.y + DX[d][1];
      if (o.kind === 'trainer' && R() < 0.35) { o.dir = d; if (!G.busy) G.events.checkSight(this.lp); continue; }
      if (Math.abs(nx - o.ox) > (o.range || 2) || Math.abs(ny - o.oy) > (o.range || 2) || this.solid(nx, ny, o) || this.lp.some((p) => p.x === nx && p.y === ny) || this.map.warps.some((w) => w.x === nx && w.y === ny)) continue;
      o.fx = o.x; o.fy = o.y; o.x = nx; o.y = ny; o.mt = 0; o.moving = true;
    }
    // peers interpolate
    const peers = G.net?.peersHere?.() || [];
    for (const pr of peers) { const d = this.peerDraw[pr.id] || (this.peerDraw[pr.id] = { x: pr.x * TS, y: pr.y * TS }); d.x += (pr.x * TS - d.x) * Math.min(1, dt * 10); d.y += (pr.y * TS - d.y) * Math.min(1, dt * 10); }
    const ct = this.camTarget(); this.cam.x += (ct.x - this.cam.x) * Math.min(1, dt * 10); this.cam.y += (ct.y - this.cam.y) * Math.min(1, dt * 10);
    if (Math.abs(ct.x - this.cam.x) < 0.5) this.cam.x = ct.x; if (Math.abs(ct.y - this.cam.y) < 0.5) this.cam.y = ct.y;
    for (const f of this.fx) { f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 80 * dt; f.life -= dt; } this.fx = this.fx.filter((f) => f.life > 0);
    S.playtime += dt;
  }
  tryMove(p, d, run) {
    p.dir = d; const nx = p.x + DX[d][0], ny = p.y + DX[d][1]; const m = this.map;
    // gates
    if (m.gateNorth && ny <= m.gateNorth.y && d === 'up') {
      const g = m.gateNorth;
      if ((g.flag && !G.save.flags[g.flag]) || (g.badge !== undefined && !G.save.badges[g.badge])) { G.events.gateBlocked(m, p); return; }
    }
    const warp = m.warps.find((w) => w.x === nx && w.y === ny);
    const swimOk = p.surf && m.get(nx, ny) === T.WATER && !this.objAt(nx, ny);
    const blk = this.objAt(nx, ny);
    if (blk && blk !== p && PEOPLE.has(blk.kind) && !blk.moving && !SOLID.has(m.get(nx, ny))) {
      const beaten = blk.kind === 'trainer' && G.save.trainers[blk.key];
      blk.push = (blk.push || 0) + 1;
      if ((beaten || blk.push >= 3) && this.stepAside(blk, p, d)) { blk.push = 0; if (this.bumpT <= 0) { audio.sfx('blip'); this.bumpT = 0.3; } return; }
    }
    if (this.solid(nx, ny) && !warp && !swimOk) { if (this.bumpT <= 0) { audio.sfx('bump'); this.bumpT = 0.3; } return; }
    // keep local co-op players on one screen
    if (this.lp.length > 1) {
      const xs = this.lp.map((q) => (q === p ? nx : q.x)), ys = this.lp.map((q) => (q === p ? ny : q.y));
      if (Math.max(...xs) - Math.min(...xs) > view.w / TS - 3 || Math.max(...ys) - Math.min(...ys) > view.h / TS - 3) { if (this.bumpT <= 0) { audio.sfx('bump'); this.bumpT = 0.4; } return; }
    }
    if (warp && warp.door && G.events.doorBlocked(warp)) return;
    if (warp && warp.stairs && !G.save.flags.topic) { G.events.roomLocked(p); return; } // pick a subject before leaving your room
    p.fx = p.x; p.fy = p.y; p.x = nx; p.y = ny; p.mt = 0; p.moving = true; p.stepT = this.boarding(p) ? 0.065 : run ? 0.1 : 0.18;
    this.followStep(p);
  }
  afterStep(p) {
    const m = this.map; this.savePos(); G.net?.sendPos?.();
    const w = m.warps.find((q) => q.x === p.x && q.y === p.y);
    if (w) { const [tx, ty] = resolveWarp(G.W, w, m.id); if (w.hole) { audio.sfx('faint'); ui.toast('Whoa! You fell through a hole!'); } this.warp(w.to, tx, ty, w.dir || p.dir, w); return; }
    if (p.surf && m.get(p.x, p.y) !== T.WATER) { p.surf = false; audio.sfx('blip'); }
    if (G.busy) return;
    if (p.surf && m.encounter && !m.noEncounters) { if (this.noEnc > 0) this.noEnc--; else if (R() < 0.04) { G.events.wild(p); return; } }
    if (m.encounter && m.get(p.x, p.y) === T.TALL) {
      if (this.noEnc > 0) this.noEnc--; else if (R() < 0.085) { G.events.wild(p); return; }
    }
    G.events.checkSight(this.lp);
  }
  interact(p) {
    let tx = p.x + DX[p.dir][0], ty = p.y + DX[p.dir][1];
    let o = this.objAt(tx, ty);
    if (!o && p.i === 0 && this.fol && !this.fol.moving && this.fol.x === tx && this.fol.y === ty && this.followMon()) { G.events.interact({ kind: 'partner' }, 0); return; }
    if (!o && this.map.get(tx, ty) === T.COUNTER) o = this.objAt(tx + DX[p.dir][0], ty + DX[p.dir][1]);
    if (o) { if (PEOPLE.has(o.kind) && !o.fixedDir) o.dir = { up: 'down', down: 'up', left: 'right', right: 'left' }[p.dir]; G.events.interact(o, p.i); }
    else if (this.map.clearable && this.map.clearable.has(this.map.get(tx, ty))) G.events.fieldObstacle(this.map.get(tx, ty), tx, ty, p.i);
    else if (!p.surf && this.map.get(tx, ty) === T.WATER) G.events.swim(p, tx, ty);
  }
  async warp(to, tx, ty, dir, w) {
    G.busy++; G.warping = true; audio.sfx(w && (w.door || w.stairs) ? 'door' : 'blip');
    await ui.fade(true, 220);
    const spots = this.lp.map((p, k) => ({ x: tx + (k % 2 ? (k === 1 ? 1 : -1) : 0) * (k ? 1 : 0), y: ty + (k >= 2 ? 1 : 0) * (dir === 'up' ? 1 : -1) * 0, dir }));
    // spread co-op players onto free tiles near the arrival point
    const m = getMap(G.W, to); const free = (x, y) => x >= 0 && y >= 0 && x < m.w && y < m.h && !SOLID.has(m.get(x, y)) && !m.objs.some((o) => o.x === x && o.y === y) && !m.warps.some((q) => q.x === x && q.y === y);
    const used = new Set();
    spots.forEach((s, k) => { if (k === 0) { used.add(tx + ',' + ty); s.x = tx; s.y = ty; return; } for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [2, 0], [-2, 0], [0, 0]]) { const x = tx + ox, y = ty + oy; if ((free(x, y) || (ox === 0 && oy === 0)) && !used.has(x + ',' + y)) { s.x = x; s.y = y; used.add(x + ',' + y); break; } } });
    const prevName = this.map?.name;
    this.load(to, spots);
    await ui.fade(false, 220);
    G.busy--; G.warping = false;
    G.events.onEnter(this.map, prevName);
  }
  // ------------------------------------------------------------ render
  render(g) {
    const m = this.map; if (!m) return; const B = BIOMES[m.biome] ? m.biome : 'meadow'; const inside = m.kind === 'interior';
    const frame = Math.floor(this.t * 2) % 2; const atlas = tileAtlas(inside ? 'interior' : B, frame);
    const cx = Math.round(this.cam.x), cy = Math.round(this.cam.y);
    g.fillStyle = inside ? '#0d0a14' : BIOMES[B].tree2; g.fillRect(0, 0, view.w, view.h);
    if (this.bake) g.drawImage(this.bake, -cx, -cy);
    const x0 = Math.floor(cx / TS), y0 = Math.floor(cy / TS); const x1 = x0 + Math.ceil(view.w / TS), y1 = y0 + Math.ceil(view.h / TS);
    const ents = [];
    for (let y = y0; y <= y1 + 2; y++) for (let x = x0 - 1; x <= x1 + 1; x++) {
      if (x < 0 || y < 0 || x >= m.w || y >= m.h) continue; const t = m.t[y * m.w + x];
      if (ANIMATED.has(t) && y <= y1) g.drawImage(atlas, t * TS, 0, TS, TS, x * TS - cx, y * TS - cy, TS, TS);
      else if (t === T.TREE && !inside) { const v = hash(x * 7 + y * 131) % 4; const img = tallTree(B, v, frame); ents.push({ y: y * TS + 2, draw: () => g.drawImage(img, x * TS - 3 - cx, y * TS + 16 - 32 - cy) }); }
    }
    if (!inside) drawShore(g, m, cx, cy, this.t, BIOMES[B]);
    for (const o of this.objs) { if (!this.visible(o)) continue; ents.push({ y: o.py + 4, draw: () => this.drawObj(g, o, cx, cy) }); }
    const f = this.fol; const fm = f && this.followMon(); const p0 = this.lp[0];
    if (fm && fm.hp > 0 && !p0.surf && !(f.x === p0.x && f.y === p0.y && !f.moving)) ents.push({ y: f.py + 4.05, draw: () => this.drawPartner(g, f, fm, f.px - cx, f.py - cy) });
    for (const p of this.lp) if (p.surf) ents.push({ y: p.py + 4.08, draw: () => this.drawSurf(g, p, p.px - cx, p.py - cy) });
    for (const p of this.lp) ents.push({ y: p.py + 4.1, draw: () => this.drawPerson(g, p.sheet, p.px - cx, p.py - cy, p.dir, p.moving ? (Math.floor(p.mt * 2) % 2) + 1 : 0, this.lp.length > 1 ? 'P' + (p.i + 1) : null, G.save.players[p.i].color, p) });
    for (const pr of G.net?.peersHere?.() || []) { const d = this.peerDraw[pr.id]; if (!d) continue; const sheet = pr.sheet || (pr.sheet = personSheet(personPalette(hash(pr.name), { shirt: pr.color || '#888' }))); const mv = Math.abs(d.x - pr.x * TS) + Math.abs(d.y - pr.y * TS) > 1; ents.push({ y: d.y + 4, draw: () => { this.drawPerson(g, sheet, d.x - cx, d.y - cy, pr.dir || 'down', mv ? (Math.floor(this.t * 6) % 2) + 1 : 0, pr.name, pr.color || '#888', { x: Math.round(d.x / TS), y: Math.round(d.y / TS) }); if (pr.bubble && pr.bubbleUntil > Date.now()) this.bubble(g, d.x - cx + 8, d.y - cy - 14, pr.bubble); } }); }
    ents.sort((a, b) => a.y - b.y).forEach((e) => e.draw());
    if (this.hearts) for (const h of this.hearts) { const x = Math.round(h.x - cx), y = Math.round(h.y - cy), a = Math.min(1, h.t); g.globalAlpha = a; g.fillStyle = '#ff5d8a'; g.fillRect(x - 2, y, 2, 2); g.fillRect(x + 1, y, 2, 2); g.fillRect(x - 3, y + 1, 7, 2); g.fillRect(x - 2, y + 3, 5, 1); g.fillRect(x - 1, y + 4, 3, 1); g.fillRect(x, y + 5, 1, 1); g.globalAlpha = 1; }
    for (const f of this.fx) { g.globalAlpha = Math.min(1, f.life * 2); g.fillStyle = f.c; g.fillRect(Math.round(f.x - cx), Math.round(f.y - cy), 2, 2); } g.globalAlpha = 1;
    if (!inside && B === 'snow') { g.fillStyle = 'rgba(255,255,255,0.8)'; for (let i = 0; i < 40; i++) { const x = (i * 97 + this.t * 20 * (1 + (i % 3))) % view.w, y = (i * 53 + this.t * 30 * (1 + (i % 2))) % view.h; g.fillRect(x, y, 1, 1); } }
    if (!inside) { if (m.era) drawEraTint(g, this.t, view, m.era); else if (G.settings?.seasonFx !== false) drawSeason(g, this.t, view, season().fx, B); }
    if (!inside && B === 'neon') { g.fillStyle = 'rgba(40,0,80,0.12)'; g.fillRect(0, 0, view.w, view.h); }
    if (!inside && B === 'volcano') { g.fillStyle = 'rgba(255,80,20,0.08)'; g.fillRect(0, 0, view.w, view.h); for (let i = 0; i < 18; i++) { const x = (i * 61 + this.t * 9) % view.w, y = view.h - ((i * 37 + this.t * 25 * (1 + (i % 3))) % view.h); g.fillStyle = i % 2 ? '#ffb040' : '#ff6a2a'; g.fillRect(x, y, 1, 1); } }
    // lighting: real-world time of day outdoors (Settings → Day / night cycle)
    const blackout = m.blackout !== undefined && !G.save.flags['mob' + m.blackout];
    let phase = !inside && G.settings.daynight !== false ? dayPhase() : { dark: 0 };
    if (m.dark || blackout) phase = { ...phase, dark: Math.max(phase.dark || 0, m.crypt ? 0.78 : 0.86) };
    const lights = [];
    if (phase.dark > 0.01) {
      for (const p of this.lp) lights.push({ x: p.px - cx + 8, y: p.py - cy + 4, r: 56 });
      for (const b of m.buildings) { const roofH = (b.h - 2) * TS; for (let i = 0; i < b.w; i++) { const wx = b.x * TS + i * TS + 8 - cx, wy = b.y * TS + roofH + 11 - cy; if (wx < -30 || wy < -30 || wx > view.w + 30 || wy > view.h + 30) continue; lights.push({ x: wx, y: wy, r: i === Math.floor(b.w / 2) ? 30 : 22, warm: true, a: 0.9 }); } }
      for (const o of this.objs) if ((o.kind === 'item' || o.kind === 'note') && !o.hidden && this.visible(o)) lights.push({ x: o.px - cx + 8, y: o.py - cy + 8, r: 16, a: 0.6 });
    }
    drawLighting(g, view.w, view.h, phase, lights);
    if (input.runLock.some((v, i) => v && i < this.lp.length)) { g.font = '8px "Press Start 2P"'; g.textAlign = 'right'; const tx = 'RUN ON'; const w = g.measureText(tx).width + 8; g.fillStyle = 'rgba(20,16,28,0.8)'; g.fillRect(view.w - w - 4, view.h - 16, w, 12); g.fillStyle = '#ffd23f'; g.fillText(tx, view.w - 8, view.h - 7); }
  }
  questTick(k, v) { G.story?.tick?.(k, v); }
  boarding(p) { return p && p.i === 0 && G.save.flags.longboard && G.save.flags.boardOn && this.map && this.map.kind !== 'interior' && !p.surf; }
  drawPerson(g, sheet, x, y, dir, f, tag, col, p) {
    x = Math.round(x); y = Math.round(y); if (p && p.surf) { y -= 9; f = 0; }
    if (this.boarding(p)) { const side = dir === 'left' || dir === 'right'; g.fillStyle = '#14101c'; if (side) { g.fillRect(x - 1, y + 12, 18, 4); g.fillStyle = '#ff4fd8'; g.fillRect(x, y + 12, 16, 2); g.fillStyle = '#ffd23f'; g.fillRect(x + 2, y + 15, 2, 2); g.fillRect(x + 12, y + 15, 2, 2); } else { g.fillRect(x + 3, y + 6, 10, 12); g.fillStyle = '#ff4fd8'; g.fillRect(x + 4, y + 7, 8, 10); g.fillStyle = '#ffd23f'; g.fillRect(x + 4, y + 7, 2, 2); g.fillRect(x + 10, y + 15, 2, 2); } y -= 3; f = 0; }
    if (!(p && p.surf)) { g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x + 3, y + 13, 10, 3); }
    g.drawImage(sheet, f * 16, DIR_ROW[dir] * 20, 16, 20, x, y - 6, 16, 20);
    if (p && this.map.get(p.x, p.y) === T.TALL && !p.moving) { const atlas = tileAtlas(this.map.biome, Math.floor(this.t * 2) % 2); g.drawImage(atlas, T.TALL * TS, 8, TS, 8, x, y + 8, TS, 8); }
    if (tag) { g.font = '8px "VT323"'; g.textAlign = 'center'; const w = g.measureText(tag).width + 4; g.fillStyle = col; g.fillRect(x + 8 - w / 2, y - 15, w, 8); g.fillStyle = '#fff'; g.fillText(tag, x + 8, y - 8.5); }
  }
  drawObj(g, o, cx, cy) {
    const x = o.px - cx, y = o.py - cy;
    if (o.sheet) {
      this.drawPerson(g, o.sheet, x, y, o.dir || 'down', o.moving ? (Math.floor(o.mt * 2) % 2) + 1 : 0, null, null, o);
      if (o.bang && o.bang > this.t) { g.fillStyle = '#fff'; g.fillRect(x + 5, y - 20, 6, 11); g.fillStyle = '#e04848'; g.fillRect(x + 7, y - 19, 2, 6); g.fillRect(x + 7, y - 12, 2, 2); }
      if (o.kind === 'trainer' && !G.save.trainers[o.key]) { /* undefeated: subtle marker */ }
      return;
    }
    if (o.hidden) { const ph = (this.t * 0.8 + (o.x * 7 + o.y * 13) % 10 / 10) % 2.6; if (ph < 0.5) { const a = Math.sin(ph / 0.5 * Math.PI); g.fillStyle = `rgba(255,255,230,${a})`; const cx2 = Math.round(x) + 8, cy2 = Math.round(y) + 9; g.fillRect(cx2 - 1, cy2 - 3, 2, 6); g.fillRect(cx2 - 3, cy2 - 1, 6, 2); } return; }
    if (o.kind === 'legend') { const sp = G.W.species[o.sp]; const img = monsterCanvas(sp, false); const bob = Math.sin(this.t * 2) * 2; const cx = Math.round(x) + 8, by = Math.round(y) + 14;
      g.save(); g.globalAlpha = 0.25 + Math.sin(this.t * 3) * 0.1; g.fillStyle = sp.rarity === 'mythic' ? '#ff9ff0' : '#ffd23f'; g.beginPath(); g.ellipse(cx, by - 14, 20, 18, 0, 0, 7); g.fill(); g.restore();
      g.fillStyle = '#5a5070'; g.fillRect(cx - 10, by - 2, 20, 5); g.fillStyle = '#8a80a8'; g.fillRect(cx - 9, by - 2, 18, 2);
      g.drawImage(img, cx - 16, by - 34 + bob, 32, 32); return; }
    if (o.kind === 'ride') { drawObject(g, 'ride_' + o.ride, Math.round(x), Math.round(y), this.t); return; }
    if (o.kind === 'deco') { drawObject(g, 'deco_' + o.art, Math.round(x), Math.round(y), this.t, o); return; }
    if (o.kind === 'switch') { drawObject(g, G.save.flags[`sw${o.ci}_${o.sw}`] ? 'switch_on' : 'switch_off', Math.round(x), Math.round(y), this.t); return; }
    drawObject(g, o.kind === 'rift' && (G.save.echoes || []).some((e) => e.due <= Date.now()) ? 'riftdue' : o.kind, Math.round(x), Math.round(y), this.t);
    if (o.kind === 'station') { g.fillStyle = '#ffd23f'; g.font = '8px "Press Start 2P"'; g.textAlign = 'center'; g.fillText({ match: '≡', sequence: '#', speed: '!' }[o.game], Math.round(x) + 8, Math.round(y) - 1 + Math.sin(this.t * 3) * 1.5); }
  }
  drawSurf(g, p, x, y) {
    const pl = G.save.players[p.i]; const m = pl.party.find((q) => q.hp > 0) || pl.party[0]; const t = this.t;
    g.fillStyle = 'rgba(255,255,255,0.55)'; for (let i = 0; i < 3; i++) { const a = t * 3 + i * 2.1; g.fillRect(Math.round(x + 8 + Math.cos(a) * 11), Math.round(y + 14 + Math.sin(a) * 3), 3, 1); }
    if (!m) return; const img = monsterCanvas(G.W.species[m.sp], p.dir === 'up', lookOf(m)); const bob = Math.round(Math.sin(t * 4) * 1);
    g.drawImage(img, Math.round(x - 6), Math.round(y - 13 + bob), 28, 28);
  }
  drawPartner(g, f, m, x, y) {
    const sp = G.W.species[m.sp]; if (!sp) return;
    const img = monsterCanvas(sp, f.dir === 'up', lookOf(m));
    const hop = f.moving ? -Math.abs(Math.sin(f.mt * Math.PI)) * 3 : f.hopT > 0 ? -Math.abs(Math.sin(f.hopT * 11)) * 5 : Math.sin(this.t * 3) * 0.6;
    const S = 30;
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.beginPath(); g.ellipse(x + 8, y + 13, 7, 2.5, 0, 0, 6.29); g.fill();
    g.save();
    if (f.dir === 'right') { g.translate(x + 8, 0); g.scale(-1, 1); g.translate(-(x + 8), 0); }
    g.drawImage(img, 0, 0, img.width, img.height, Math.round(x + 8 - S / 2), Math.round(y + 17 - S + hop), S, S);
    g.restore();
    if (this.map.get(f.x, f.y) === T.TALL && !f.moving) { const atlas = tileAtlas(this.map.biome, Math.floor(this.t * 2) % 2); g.drawImage(atlas, T.TALL * TS, 8, TS, 8, x, y + 8, TS, 8); }
    if (f.emote && f.emoteT > 0) this.bubble(g, x + 8, y - 8, f.emote);
  }
  bubble(g, x, y, text) { text = text.slice(0, 28); g.font = '8px "VT323"'; const w = g.measureText(text).width + 6; g.fillStyle = '#fff'; g.fillRect(x - w / 2, y - 9, w, 10); g.fillStyle = '#14101c'; g.textAlign = 'center'; g.fillText(text, x, y - 1.5); }
}
function shadeHat(c) { return c; }
export { PLAYER_COLORS };
