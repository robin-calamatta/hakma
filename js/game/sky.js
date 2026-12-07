// Sky places: reachable ONLY by Soar (5th badge). Teleport can't reach them.
// Each has a glider launch to fly back down, rarer wild Hakma, treasure and sky trainers.
import { T } from '../core/sprites.js';
import { rng, hash } from '../core/rng.js';
import { grid, npc, worldSeed } from './maps.js';

export const SKY_PLACES = [
  { id: 'sky1', name: 'Skyreach Peak', icon: '🏔', need: 5, blurb: 'A snowy summit above the clouds. Rare Hakma and a hermit who knows the sky\'s secrets.' },
  { id: 'sky2', name: 'Cloud Isles', icon: '☁', need: 5, blurb: 'Floating islands joined by cloud bridges, with treasure and sky sailors.' },
  { id: 'sky3', name: 'Stormcrest Aerie', icon: '🌩', need: 7, blurb: 'The storm-wrapped nest of the Sky Guardian. Epic Hakma gather here. (7 badges)' },
];

const place = (m, x, y, o) => { if (m.get(x, y) === T.TALL || m.get(x, y) === T.WATER || m.get(x, y) === T.ROCK) m.set(x, y, T.PATH); m.objs.push({ x, y, ...o }); };
const item = (m, x, y, it, key, count = 1, hidden = false) => place(m, x, y, { kind: 'item', item: it, count, key, ...(hidden ? { hidden: true, walkable: true } : {}) });
const glider = (m, x, y) => place(m, x, y, { kind: 'deco', art: 'glider', glide: true, decor: true, text: ['A glider launch. Hold on tight and glide back down to the ground!'] });
const sign = (m, x, y, text) => { m.set(x, y, T.SIGN); m.objs.push({ x, y, kind: 'sign', text }); };
const trainer = (W, m, x, y, dir, key, cls, n, lvlAdd, rt, extra = {}) => {
  const nm = W.trainerName(hash(W.id + worldSeed() + key)); const hi = W.routeLevels(rt)[1];
  place(m, x, y, { kind: 'trainer', dir, sight: 3, key, name: nm.name, cls, team: W.makeTeam(hash(W.id + worldSeed() + key + 'tm'), W.routeLines(rt), n, hi + lvlAdd), money: (hi + 4) * 30, qci: 7, ...extra });
};

export function skyMap(W, k) {
  const R = rng(hash(W.id + worldSeed() + 'sky' + k)); void R;
  if (k === 1) { // Skyreach Peak — climb from the landing up to the summit
    const w = 24, h = 22, m = grid(w, h, T.ROCK);
    m.rect(2, 16, 20, 5, T.PATH); m.rect(3, 17, 5, 3, T.TALL); m.rect(16, 17, 5, 3, T.TALL);
    m.rect(10, 11, 4, 5, T.PATH);
    m.rect(3, 9, 18, 3, T.PATH); m.rect(4, 9, 4, 2, T.TALL); m.rect(16, 9, 4, 2, T.TALL);
    m.rect(4, 5, 3, 4, T.PATH);
    m.rect(4, 2, 16, 4, T.PATH); m.rect(14, 3, 4, 2, T.TALL);
    glider(m, 8, 19); sign(m, 13, 17, ['Skyreach Peak', 'Only Hakma that can Soar ever reach this summit. Rare kinds nest in the snowy grass.']);
    trainer(W, m, 12, 10, 'down', 'sky1t0', 'Mountaineer', 2, 1, 8); trainer(W, m, 9, 3, 'right', 'sky1t1', 'Mountaineer', 3, 2, 8);
    m.objs.push(npc(18, 3, { name: 'Peak Hermit', tips: ['You flew all the way up here? Your Hakma must be strong.', 'Two more sky places exist: the Cloud Isles, and the Aerie where the Sky Guardian waits for trainers with seven badges.', 'Up here the air is thin… and the Hakma are rare.'] }));
    place(m, 12, 2, { kind: 'deco', art: 'telescope', scope: true, decor: true });
    item(m, 5, 3, 'cube3', 'sky1i0', 2); item(m, 19, 5, 'maxtonic', 'sky1i1'); item(m, 20, 10, 'shard', 'sky1h', 1, true);
    Object.assign(m, { name: 'Skyreach Peak', kind: 'route', biome: 'snow', music: 'mystic', ci: 7, encounter: 8, encRate: 1.3, secret: true, sky: true, rareBoost: 1, arrive: [11, 18] });
    return m;
  }
  if (k === 2) { // Cloud Isles — floating islands joined by cloud bridges
    const w = 30, h = 22, m = grid(w, h, T.WATER);
    const isle = (x0, y0, iw, ih) => { m.rect(x0, y0, iw, ih, T.PATH); m.rect(x0 + 1, y0 + 1, iw - 2, ih - 2, T.GRASS); };
    isle(2, 15, 8, 6); isle(12, 12, 8, 7); isle(21, 15, 8, 6); isle(4, 2, 11, 7); isle(18, 2, 10, 7);
    m.rect(10, 17, 2, 1, T.PATH); m.rect(20, 16, 1, 1, T.PATH); m.rect(13, 9, 2, 3, T.PATH); m.rect(18, 9, 1, 3, T.PATH);
    m.rect(13, 13, 4, 2, T.TALL); m.rect(22, 16, 4, 3, T.TALL); m.rect(5, 3, 4, 3, T.TALL); m.rect(23, 3, 4, 3, T.TALL);
    glider(m, 3, 16); sign(m, 7, 16, ['Cloud Isles', 'Stay on the cloud bridges — the open sky below goes all the way down!']);
    m.objs.push(npc(5, 19, { name: 'Cloud Keeper', tips: ['Welcome to the Cloud Isles! Nothing but Soar can bring you here.', 'Treasure sits on every isle. The sky sailors guard the best of it.', 'Epic Hakma drift through the cloud grass after storms.'] }));
    trainer(W, m, 17, 14, 'left', 'sky2t0', 'Sky Sailor', 2, 2, 8); trainer(W, m, 20, 4, 'down', 'sky2t1', 'Sky Sailor', 3, 3, 9);
    item(m, 27, 19, 'cube3', 'sky2i0', 2); item(m, 12, 3, 'revive', 'sky2i1', 2); item(m, 26, 7, 'maxtonic', 'sky2i2'); item(m, 7, 7, 'tm_' + ['logic', 'cipher', 'spark', 'data', 'structure', 'flux'][hash(W.id + 'skytm') % 6], 'sky2i3'); item(m, 18, 17, 'shard', 'sky2h', 1, true);
    Object.assign(m, { name: 'Cloud Isles', kind: 'route', biome: 'cloud', music: 'mystic', ci: 7, encounter: 8, encRate: 1.3, secret: true, sky: true, rareBoost: 1, arrive: [5, 17] });
    return m;
  }
  // Stormcrest Aerie — the Sky Guardian's nest
  const w = 22, h = 20, m = grid(w, h, T.WATER);
  m.rect(2, 2, 18, 16, T.PATH); m.rect(3, 3, 16, 14, T.GRASS);
  m.rect(3, 8, 5, 6, T.TALL); m.rect(14, 8, 5, 6, T.TALL); m.rect(8, 11, 6, 2, T.TALL);
  for (const [x, y] of [[2, 2], [19, 2], [2, 17], [19, 17], [6, 5], [15, 5]]) m.set(x, y, T.ROCK);
  m.rect(9, 6, 4, 2, T.PATH);
  glider(m, 9, 16); sign(m, 12, 15, ['Stormcrest Aerie', 'The Sky Guardian tests every trainer who lands here. Epic Hakma ride the storm winds.']);
  trainer(W, m, 11, 5, 'down', 'sky3boss', 'Sky Guardian', 3, 5, 9, { sight: 4, lines: ['Few trainers ever reach the Aerie.', 'Show me that your Hakma can fly higher than the storm!'] });
  trainer(W, m, 5, 15, 'right', 'sky3t0', 'Storm Rider', 3, 3, 9);
  item(m, 9, 3, 'cube3', 'sky3i0', 3); item(m, 13, 3, 'maxtonic', 'sky3i1', 2); item(m, 17, 15, 'shard', 'sky3i2', 1); item(m, 4, 4, 'revive', 'sky3h', 2, true);
  Object.assign(m, { name: 'Stormcrest Aerie', kind: 'route', biome: 'cloud', music: 'mystic', ci: 7, encounter: 9, encRate: 1.4, secret: true, sky: true, rareBoost: 2, arrive: [11, 16] });
  return m;
}
