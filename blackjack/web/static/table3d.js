/*
 * Table3D — the three.js casino table: felt, rail, shoe, cards, chips, lamp.
 * Knows nothing about the API; app.js feeds it serialized game state.
 */
import * as THREE from 'three';

// ─── Dimensions (world units ≈ inches / 4) ────────────────────────────────
const CARD_W = 0.78;
const CARD_H = 1.09;
const TABLE_R = 6.6;                 // radius of the felt's player-side arc
const CENTER_Z = -3.4;               // centre of that arc = the dealer's straight edge
const SEAT_RING = 4.5;              // distance from centre to the player's cards
const BET_RING = 5.92;               // distance from centre to the betting circles
const DEALER_Z = -1.75;
const SHOE_POS = new THREE.Vector3(4.35, 0.42, -2.55);
const DISCARD_POS = new THREE.Vector3(-4.35, 0.02, -2.55);
const RACK_POS = new THREE.Vector3(0, 0.08, -3.05);

const C = {
  felt: '#12385A',
  room: '#0A1322',
  brass: '#C9A45C',
  ivory: '#F3ECDC',
  claret: '#7A1D2D',
  ink: '#1B2233',
  red: '#B3263A',
};

const CHIP_DENOMS = [
  { v: 500, color: '#4E3A78', edge: '#E9DDBF' },
  { v: 100, color: '#23272F', edge: '#C9A45C' },
  { v: 25, color: '#1F5E5B', edge: '#F3ECDC' },
  { v: 5, color: '#7A1D2D', edge: '#F3ECDC' },
  { v: 1, color: '#E9E2D0', edge: '#12385A' },
];

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPEED = REDUCED ? 0.3 : 1;

// ─── Tiny tween engine ────────────────────────────────────────────────────
const tweens = new Set();
const ease = {
  outCubic: t => 1 - Math.pow(1 - t, 3),
  inOutCubic: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inCubic: t => t * t * t,
  outBack: t => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2),
};
function tween({ duration, delay = 0, easing = ease.inOutCubic, update }) {
  return new Promise(resolve => {
    tweens.add({
      start: performance.now() + delay * 1000 * SPEED,
      duration: Math.max(1, duration * 1000 * SPEED),
      easing, update, resolve, begun: false,
    });
  });
}
function stepTweens(now) {
  for (const t of tweens) {
    if (now < t.start) continue;
    const p = Math.min(1, (now - t.start) / t.duration);
    t.update(t.easing(p), !t.begun);
    t.begun = true;
    if (p >= 1) { tweens.delete(t); t.resolve(); }
  }
}
const wait = s => new Promise(r => setTimeout(r, s * 1000 * SPEED));

// ─── Canvas helpers ───────────────────────────────────────────────────────
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function rrect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function texture(c, renderer) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
function grain(g, w, h, amount) {
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amount;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
}

const SUIT = { S: '♠︎', H: '♥︎', D: '♦︎', C: '♣︎' };

// Pip positions for number cards on a 360×504 face (x, y, flipped)
const PIP_COL = { l: 128, c: 180, r: 232 };
function pipLayout(n) {
  const T = 118, B = 386, M = 252;
  const four = [[ 'l', T ], [ 'r', T ], [ 'l', B ], [ 'r', B ]];
  const rows4 = [118, 207, 297, 386];
  const L = {
    2: [[ 'c', T ], [ 'c', B ]],
    3: [[ 'c', T ], [ 'c', M ], [ 'c', B ]],
    4: four,
    5: [...four, [ 'c', M ]],
    6: [...four, [ 'l', M ], [ 'r', M ]],
    7: [...four, [ 'l', M ], [ 'r', M ], [ 'c', 185 ]],
    8: [...four, [ 'l', M ], [ 'r', M ], [ 'c', 185 ], [ 'c', 319 ]],
    9: [...rows4.flatMap(y => [[ 'l', y ], [ 'r', y ]]), [ 'c', M ]],
    10: [...rows4.flatMap(y => [[ 'l', y ], [ 'r', y ]]), [ 'c', 162 ], [ 'c', 342 ]],
  };
  return L[n].map(([col, y]) => [PIP_COL[col], y, y > M]);
}

function drawCardFace(rank, suit) {
  // Drawn in a 360×504 coordinate space, rendered at higher resolution
  const S = 1.5;
  const [c, g] = canvas(360 * S, 504 * S);
  const red = suit === 'H' || suit === 'D';
  const ink = red ? C.red : C.ink;
  const sym = SUIT[suit];

  g.fillStyle = C.ivory;
  g.fillRect(0, 0, c.width, c.height);
  grain(g, c.width, c.height, 6);
  g.scale(S, S);

  const corner = () => {
    g.fillStyle = ink;
    g.strokeStyle = ink;
    g.lineJoin = 'round';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    // Bodoni's hairlines vanish once the card is small and tilted, so the
    // index is drawn heavy and stroked to thicken the thin strokes
    g.font = rank === '10' ? '700 78px "Bodoni Moda"' : '700 98px "Bodoni Moda"';
    g.lineWidth = 7;
    g.strokeText(rank, 58, 100);
    g.fillText(rank, 58, 100);
    g.font = '60px "DejaVu Sans", "Segoe UI Symbol", serif';
    g.fillText(sym, 58, 162);
  };
  corner();
  g.save(); g.translate(360, 504); g.rotate(Math.PI); corner(); g.restore();

  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (rank === 'A') {
    g.font = '200px "DejaVu Sans", "Segoe UI Symbol", serif';
    g.fillText(sym, 180, 262);
  } else if (rank === 'J' || rank === 'Q' || rank === 'K') {
    // Court cards: a brass-framed panel with a tall italic letter
    g.strokeStyle = C.brass; g.lineWidth = 4;
    rrect(g, 92, 84, 176, 336, 14); g.stroke();
    g.lineWidth = 1.5;
    rrect(g, 102, 94, 156, 316, 10); g.stroke();
    g.fillStyle = red ? 'rgba(179,38,58,0.07)' : 'rgba(27,34,51,0.06)';
    rrect(g, 102, 94, 156, 316, 10); g.fill();
    g.fillStyle = ink;
    g.font = '700 200px "Bodoni Moda"';
    g.strokeStyle = ink; g.lineWidth = 6; g.lineJoin = 'round';
    g.strokeText(rank, 180, 246);
    g.fillText(rank, 180, 246);
    g.font = '50px "DejaVu Sans", "Segoe UI Symbol", serif';
    g.fillText(sym, 180, 372);
  } else {
    g.font = '64px "DejaVu Sans", "Segoe UI Symbol", serif';
    for (const [x, y, flip] of pipLayout(parseInt(rank, 10))) {
      g.save(); g.translate(x, y);
      if (flip) g.rotate(Math.PI);
      g.fillText(sym, 0, 0);
      g.restore();
    }
  }
  return c;
}

function drawCardBack() {
  const [c, g] = canvas(360, 504);
  g.fillStyle = C.ivory; g.fillRect(0, 0, 360, 504);
  g.fillStyle = C.claret; rrect(g, 16, 16, 328, 472, 16); g.fill();
  // brass lattice
  g.save();
  rrect(g, 30, 30, 300, 444, 10); g.clip();
  g.strokeStyle = 'rgba(201,164,92,0.55)'; g.lineWidth = 2;
  for (let i = -504; i < 504; i += 26) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 504, 504); g.stroke();
    g.beginPath(); g.moveTo(i + 504, 0); g.lineTo(i, 504); g.stroke();
  }
  g.restore();
  g.strokeStyle = C.brass; g.lineWidth = 3;
  rrect(g, 30, 30, 300, 444, 10); g.stroke();
  // centre medallion
  g.fillStyle = C.claret;
  g.beginPath(); g.ellipse(180, 252, 62, 84, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = C.brass; g.lineWidth = 3; g.stroke();
  g.fillStyle = C.brass; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'italic 600 96px "Bodoni Moda"';
  g.fillText('21', 180, 256);
  grain(g, 360, 504, 8);
  return c;
}

function drawChipTop(denom) {
  const [c, g] = canvas(256, 256);
  g.fillStyle = denom.color; g.fillRect(0, 0, 256, 256);
  // edge inserts
  g.save(); g.translate(128, 128);
  g.fillStyle = denom.edge;
  for (let i = 0; i < 8; i++) {
    g.rotate(Math.PI / 4);
    g.fillRect(-14, -128, 28, 30);
  }
  g.restore();
  g.strokeStyle = denom.edge; g.lineWidth = 4;
  g.setLineDash([10, 8]);
  g.beginPath(); g.arc(128, 128, 78, 0, Math.PI * 2); g.stroke();
  g.setLineDash([]);
  g.fillStyle = denom.color;
  g.beginPath(); g.arc(128, 128, 70, 0, Math.PI * 2); g.fill();
  g.fillStyle = denom.edge; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `600 ${denom.v >= 100 ? 64 : 76}px "Bodoni Moda"`;
  g.fillText(String(denom.v), 128, 134);
  grain(g, 256, 256, 10);
  return c;
}

function drawChipSide(denom) {
  const [c, g] = canvas(256, 16);
  g.fillStyle = denom.color; g.fillRect(0, 0, 256, 16);
  g.fillStyle = denom.edge;
  for (let i = 0; i < 8; i++) g.fillRect(i * 32 + 8, 0, 14, 16);
  return c;
}

// ─── Geometry helpers ─────────────────────────────────────────────────────
function roundedRectGeometry(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const geo = new THREE.ShapeGeometry(s, 5);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - x) / w, (pos.getY(i) - y) / h);
  return geo;
}

function tableShape(r, back) {
  // Arc on the player side, straight edge on the dealer side.
  // Shape space: x = world x, y = -world z.
  const s = new THREE.Shape();
  s.moveTo(-r, -CENTER_Z);
  s.absarc(0, -CENTER_Z, r, Math.PI, 2 * Math.PI, false); // sweeps through y = -CENTER_Z - r (player side)
  s.lineTo(r, -CENTER_Z + back);
  s.lineTo(-r, -CENTER_Z + back);
  s.closePath();
  return s;
}

// ─── Table3D ──────────────────────────────────────────────────────────────
export class Table3D {
  constructor(canvasEl, labelLayer) {
    this.canvas = canvasEl;
    this.labelLayer = labelLayer;
    this.numSeats = 1;
    this.cards = [];          // {key, group, id, mesh, faceUp}
    this.chipStacks = new Map(); // key -> {meshes:[], value}
    this.labels = new Map();  // key -> {el, pos}
    this.discardCount = 0;
    this.mode = 'intro';
    this.clock = new THREE.Clock();
  }

  async init() {
    await Promise.all([
      document.fonts.load('600 72px "Bodoni Moda"'),
      document.fonts.load('700 72px "Bodoni Moda"'),
      document.fonts.load('italic 500 72px "Bodoni Moda"'),
      document.fonts.load('500 20px "Instrument Sans"'),
    ]).catch(() => {});

    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(C.room);
    scene.fog = new THREE.Fog(C.room, 16, 34);

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    this.camTarget = new THREE.Vector3(0, 0, -0.4);

    this._buildLights();
    this._buildTable();
    this._buildProps();
    this._buildDust();
    this._buildMaterials();

    this.activeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.76, 0.81, 64),
      new THREE.MeshBasicMaterial({ color: C.brass, transparent: true, opacity: 0, depthWrite: false }),
    );
    this.activeRing.rotation.x = -Math.PI / 2;
    this.activeRing.position.y = 0.004;
    scene.add(this.activeRing);
    this.activeRing.scale.set(1.35, 1, 1);

    this.particles = [];

    addEventListener('resize', () => this._resize());
    this._resize();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  // ── Scene construction ──
  _buildLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#5a6f9a', '#0a0f18', 0.55));
    const lamp = new THREE.SpotLight('#ffe0b0', 260, 30, 0.62, 0.75, 1.6);
    lamp.position.set(0.4, 11, 1.2);
    lamp.target.position.set(0, 0, -0.4);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(2048, 2048);
    lamp.shadow.bias = -0.0002;
    lamp.shadow.radius = 4;
    s.add(lamp, lamp.target);
    this.lamp = lamp;
    // cool rim from behind the dealer so the rail reads against the dark
    const rim = new THREE.DirectionalLight('#7f9cd6', 0.5);
    rim.position.set(-4, 5, -10);
    s.add(rim);
  }

  _feltCanvas() {
    const W = 2048, H = Math.round(2048 * ((TABLE_R + 0.6) / (2 * TABLE_R)));
    const [c, g] = canvas(W, H);
    const sx = W / (2 * TABLE_R);
    const toPx = (x, z) => [(x + TABLE_R) * sx, (z - CENTER_Z + 0.6) * sx];

    // base felt with a soft pool where the lamp lands
    g.fillStyle = C.felt; g.fillRect(0, 0, W, H);
    const [lx, ly] = toPx(0, 0);
    const pool = g.createRadialGradient(lx, ly, 50, lx, ly, W * 0.6);
    pool.addColorStop(0, 'rgba(60,110,150,0.35)');
    pool.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = pool; g.fillRect(0, 0, W, H);
    grain(g, W, H, 14);

    const [cx, cy] = toPx(0, CENTER_Z);

    // inner brass line just inside the rail
    g.strokeStyle = 'rgba(201,164,92,0.55)';
    g.lineWidth = 3;
    g.beginPath(); g.arc(cx, cy, (TABLE_R - 0.22) * sx, 0, Math.PI); g.stroke();
    g.lineWidth = 1.2;
    g.beginPath(); g.arc(cx, cy, (TABLE_R - 0.3) * sx, 0, Math.PI); g.stroke();

    // arc lettering
    const arcText = (text, radius, font, color, spacing = 1) => {
      g.font = font; g.fillStyle = color;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const widths = [...text].map(ch => g.measureText(ch).width * spacing);
      const total = widths.reduce((a, b) => a + b, 0);
      let phi = -(total / 2) / (radius * sx);
      [...text].forEach((ch, i) => {
        const a = phi + widths[i] / 2 / (radius * sx);
        g.save();
        g.translate(cx + Math.sin(a) * radius * sx, cy + Math.cos(a) * radius * sx);
        g.rotate(-a);
        g.fillText(ch, 0, 0);
        g.restore();
        phi += widths[i] / (radius * sx);
      });
    };
    arcText('Blackjack pays 3 to 2', 3.3, 'italic 500 70px "Bodoni Moda"', C.brass, 1.02);
    arcText('Dealer must stand on all 17s', 2.78, '500 30px "Instrument Sans"', 'rgba(243,236,220,0.5)', 1.18);

    // betting circles
    for (const { x, z } of this._betSpots()) {
      const [bx, by] = toPx(x, z);
      g.strokeStyle = 'rgba(201,164,92,0.8)'; g.lineWidth = 4;
      g.beginPath(); g.arc(bx, by, 0.33 * sx, 0, Math.PI * 2); g.stroke();
      g.lineWidth = 1.5;
      g.beginPath(); g.arc(bx, by, 0.39 * sx, 0, Math.PI * 2); g.stroke();
    }
    return c;
  }

  _buildTable() {
    const s = this.scene;
    const feltShape = tableShape(TABLE_R, 0.6);
    const feltGeo = new THREE.ShapeGeometry(feltShape, 96);
    // UVs from world bounds
    const pos = feltGeo.attributes.position, uv = feltGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = -pos.getY(i);
      uv.setXY(i, (x + TABLE_R) / (2 * TABLE_R), 1 - (z - CENTER_Z + 0.6) / (TABLE_R + 0.6));
    }
    this.feltMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    const felt = new THREE.Mesh(feltGeo, this.feltMat);
    felt.rotation.x = -Math.PI / 2;
    felt.receiveShadow = true;
    s.add(felt);
    this._paintFelt();

    // table body
    const bodyGeo = new THREE.ExtrudeGeometry(tableShape(TABLE_R + 0.35, 0.9), {
      depth: 0.7, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 3, curveSegments: 96,
    });
    const wood = new THREE.MeshStandardMaterial({ color: '#2a1712', roughness: 0.45, metalness: 0.1 });
    const body = new THREE.Mesh(bodyGeo, wood);
    body.rotation.x = -Math.PI / 2;
    body.position.y = -0.8;
    body.receiveShadow = true;
    s.add(body);

    // padded leather rail along the arc
    const curve = new THREE.EllipseCurve(0, 0, TABLE_R + 0.2, TABLE_R + 0.2, 0, Math.PI, false);
    const pts = curve.getPoints(160).map(p => new THREE.Vector3(p.x, 0.08, CENTER_Z + p.y));
    const path = new THREE.CatmullRomCurve3(pts);
    const rail = new THREE.Mesh(
      new THREE.TubeGeometry(path, 240, 0.3, 24, false),
      new THREE.MeshStandardMaterial({ color: '#17110f', roughness: 0.38, metalness: 0.05 }),
    );
    rail.castShadow = true; rail.receiveShadow = true;
    s.add(rail);
    // brass trim where rail meets felt
    const trim = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(
        curve.getPoints(160).map(p => new THREE.Vector3(p.x * 0.952, 0.012, CENTER_Z + p.y * 0.952)),
      ), 240, 0.025, 8, false),
      new THREE.MeshStandardMaterial({ color: C.brass, roughness: 0.3, metalness: 0.9 }),
    );
    s.add(trim);

    // floor
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(40, 48),
      new THREE.MeshStandardMaterial({ color: '#0d1626', roughness: 1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -3.2;
    floor.receiveShadow = true;
    s.add(floor);
  }

  _paintFelt() {
    if (this.feltMat.map) this.feltMat.map.dispose();
    this.feltMat.map = texture(this._feltCanvas(), this.renderer);
    this.feltMat.needsUpdate = true;
  }

  _buildProps() {
    const s = this.scene;
    // shoe: smoked acrylic box with a card peeking out
    const shoe = new THREE.Group();
    const acrylic = new THREE.MeshStandardMaterial({ color: '#2a3850', roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.38 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.62, 1.55), acrylic);
    box.castShadow = true;
    shoe.add(box);
    this._shoeStack = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.5, 1.4));
    this._shoeStack.rotation.x = 0.0;
    this._shoeStack.position.y = -0.04;
    shoe.add(this._shoeStack);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.97, 0.06, 0.25), new THREE.MeshStandardMaterial({ color: C.brass, metalness: 0.9, roughness: 0.3 }));
    lip.position.set(0, -0.28, 0.72);
    shoe.add(lip);
    shoe.position.copy(SHOE_POS).add(new THREE.Vector3(0, -0.12, -0.45));
    shoe.rotation.y = -0.5;
    s.add(shoe);

    // discard tray
    const tray = new THREE.Mesh(
      new THREE.BoxGeometry(0.98, 0.08, 1.28),
      new THREE.MeshStandardMaterial({ color: '#2a3850', roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.5 }),
    );
    tray.position.copy(DISCARD_POS).setY(0.04);
    tray.rotation.y = 0.5;
    tray.castShadow = true;
    s.add(tray);
    this.discardPile = new THREE.Mesh(
      new THREE.BoxGeometry(CARD_W, 1, CARD_H),
      [null, null, null, null, null, null],
    );
    this.discardPile.position.copy(DISCARD_POS);
    this.discardPile.rotation.y = 0.5;
    this.discardPile.visible = false;
    s.add(this.discardPile);

    // dealer chip rack — decorative stacks in the tray
    const rack = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.12, 0.55),
      new THREE.MeshStandardMaterial({ color: '#1a2230', roughness: 0.25, metalness: 0.3 }),
    );
    rack.position.copy(RACK_POS).setY(0.06);
    s.add(rack);
    this._rackGroup = new THREE.Group();
    s.add(this._rackGroup);
  }

  _buildDust() {
    if (REDUCED) return;
    const n = 260;
    const geo = new THREE.BufferGeometry();
    const p = new Float32Array(n * 3);
    this._dustSeed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 3.4;
      p[i * 3] = Math.cos(a) * r;
      p[i * 3 + 1] = Math.random() * 8 + 0.5;
      p[i * 3 + 2] = Math.sin(a) * r - 0.4;
      this._dustSeed[i] = Math.random() * 100;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({
      color: '#ffe3b8', size: 0.035, transparent: true, opacity: 0.45,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.scene.add(this.dust);
  }

  _buildMaterials() {
    const r = this.renderer;
    this.cardGeo = roundedRectGeometry(CARD_W, CARD_H, 0.05);
    this.backMat = new THREE.MeshStandardMaterial({ map: texture(drawCardBack(), r), roughness: 0.5 });
    this.faceMats = new Map();
    this.chipGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.055, 40);
    this.chipMats = new Map();
    for (const d of CHIP_DENOMS) {
      const top = new THREE.MeshStandardMaterial({ map: texture(drawChipTop(d), r), roughness: 0.4 });
      const sideTex = texture(drawChipSide(d), r);
      sideTex.wrapS = THREE.RepeatWrapping; sideTex.repeat.set(2, 1);
      const side = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.45 });
      this.chipMats.set(d.v, [side, top, top]);
    }
    const pileSide = new THREE.MeshStandardMaterial({ color: '#b9b1a1', roughness: 0.9 });
    this.discardPile.material = [pileSide, pileSide, this.backMat, pileSide, pileSide, pileSide];
    const shoeFront = this.backMat;
    this._shoeStack.material = [pileSide, pileSide, pileSide, pileSide, shoeFront, pileSide];

    // dealer rack stacks
    let x = -2.8 + 0.28;
    for (const d of CHIP_DENOMS) {
      for (let k = 0; k < 2; k++) {
        const stack = 6 + Math.floor(Math.random() * 5);
        for (let i = 0; i < stack; i++) {
          const m = new THREE.Mesh(this.chipGeo, this.chipMats.get(d.v));
          m.rotation.z = Math.PI / 2;
          m.position.set(x + i * 0.056, 0.32, RACK_POS.z);
          m.castShadow = true;
          this._rackGroup.add(m);
        }
        x += 0.56;
      }
    }
    this._rackGroup.scale.set(0.5, 0.5, 0.5);
    this._rackGroup.position.set(0, 0, RACK_POS.z * 0.5);
  }

  _faceMat(rank, suit) {
    const id = rank + suit;
    if (!this.faceMats.has(id)) {
      this.faceMats.set(id, new THREE.MeshStandardMaterial({
        map: texture(drawCardFace(rank, suit), this.renderer),
        // tint + matte finish so faces sit in the lamp light instead of glowing
        color: '#cfc8b9', roughness: 0.85,
      }));
    }
    return this.faceMats.get(id);
  }

  _makeCard(cardData) {
    const group = new THREE.Group();
    const front = new THREE.Mesh(this.cardGeo, cardData.hidden ? this.backMat : this._faceMat(cardData.rank, cardData.suit));
    front.rotation.x = -Math.PI / 2;
    front.position.y = 0.0015;
    front.castShadow = true;
    const back = new THREE.Mesh(this.cardGeo, this.backMat);
    back.rotation.x = Math.PI / 2;
    back.position.y = -0.0015;
    group.add(front, back);
    group.userData.front = front;
    this.scene.add(group);
    return group;
  }

  // ── Layout ──
  _seatAngles(n) {
    return n === 1 ? [0] : n === 2 ? [-0.3, 0.3] : [-0.5, 0, 0.5];
  }
  _polar(theta, radius) {
    return { x: radius * Math.sin(theta), z: CENTER_Z + radius * Math.cos(theta) };
  }
  _betSpots() {
    return this._seatAngles(this.numSeats).map(t => this._polar(t, BET_RING));
  }
  /** Frame of reference for hand `h` of `k` in `seat`. */
  _handFrame(seat, h, k) {
    const theta = this._seatAngles(this.numSeats)[seat];
    const base = this._polar(theta, SEAT_RING);
    const tangent = new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta));
    const outward = new THREE.Vector3(Math.sin(theta), 0, Math.cos(theta));
    const maxSpan = this.numSeats === 1 ? 4.2 : this.numSeats === 2 ? 2.7 : 1.9;
    const spacing = k > 1 ? Math.min(1.15, maxSpan / (k - 1)) : 0;
    const origin = new THREE.Vector3(base.x, 0, base.z).addScaledVector(tangent, (h - (k - 1) / 2) * spacing);
    return { origin, tangent, outward, yaw: theta };
  }
  _cardTarget(seat, h, k, i, n) {
    const f = this._handFrame(seat, h, k);
    const fan = k > 2 ? 0.24 : 0.32;
    const pos = f.origin.clone()
      .addScaledVector(f.tangent, i * fan - (n - 1) * fan / 2)
      .addScaledVector(f.outward, i * 0.045 - 0.06);
    pos.y = 0.012 + i * 0.004;
    return { pos, yaw: f.yaw };
  }
  _dealerTarget(i, n) {
    const spread = 0.62;
    return { pos: new THREE.Vector3((i - (n - 1) / 2) * spread, 0.012 + i * 0.004, DEALER_Z), yaw: 0 };
  }

  handLabelPos(seat, h, k) {
    const f = this._handFrame(seat, h, k);
    return f.origin.clone().addScaledVector(f.outward, 0.88).setY(0.02);
  }
  betLabelPos(seat) {
    const { x, z } = this._betSpots()[seat];
    return new THREE.Vector3(x, 0.02, z + 0.62);
  }
  dealerLabelPos() {
    return new THREE.Vector3(0, 0.02, DEALER_Z - 0.88);
  }

  // ── Camera ──
  _seatCamera(view = this.view) {
    const aspect = this.camera.aspect;
    const portrait = aspect < 1;
    const need = portrait ? [5.8, 6.8, 7.8][this.numSeats - 1] : 9.6; // world width we want in view
    const d = Math.max(10.8, need / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * aspect));
    // portrait screens look down more steeply so the table fills the height
    const dir = portrait ? new THREE.Vector3(0, 0.9, 0.44).normalize() : new THREE.Vector3(0, 0.74, 0.67).normalize();
    const target = new THREE.Vector3(0, 0, portrait ? 0.45 : 0.15);
    const pos = target.clone().addScaledVector(dir, d);
    if (view === 'betting') {
      // lean in over the betting circles so they clear the betting panel
      target.z += aspect < 1 ? 2.2 : 1.6;
      pos.y -= aspect < 1 ? 1.5 : 1.0;
    }
    return { pos, target };
  }

  startIntro() {
    this.mode = 'intro';
    this._introStart = this.clock.getElapsedTime();
  }

  async sitDown(view = 'play', duration = 1.6) {
    this.view = view;
    const from = this.camera.position.clone();
    const fromT = this.camTarget.clone();
    this.mode = 'moving';
    const { pos, target } = this._seatCamera();
    await tween({
      duration, easing: ease.inOutCubic,
      update: p => {
        this.camera.position.lerpVectors(from, pos, p);
        this.camTarget.lerpVectors(fromT, target, p);
      },
    });
    this.mode = 'seated';
  }

  setSeats(n) {
    this.numSeats = n;
    this._paintFelt();
  }

  _resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1 ? 44 : 36;
    this.camera.updateProjectionMatrix();
    if (this.mode === 'seated') {
      const { pos, target } = this._seatCamera();
      this.camera.position.copy(pos);
      this.camTarget.copy(target);
    }
  }

  // ── Frame loop ──
  _frame() {
    const now = performance.now();
    const t = this.clock.getElapsedTime();
    stepTweens(now);

    if (this.mode === 'intro') {
      const a = REDUCED ? 0.4 : (t - (this._introStart || 0)) * 0.06 + 0.4;
      const d = 13;
      this.camera.position.set(Math.sin(a) * d, 6.2 + Math.sin(t * 0.2) * 0.3, CENTER_Z + 3 + Math.cos(a) * d);
      this.camTarget.set(0, 0, -0.6);
    }
    this.camera.lookAt(this.camTarget);

    if (this.dust) {
      const p = this.dust.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) + 0.0025;
        if (y > 8.5) y = 0.4;
        p.setY(i, y);
        p.setX(i, p.getX(i) + Math.sin(t * 0.3 + this._dustSeed[i]) * 0.0015);
      }
      p.needsUpdate = true;
    }

    if (this.activeRing.userData.on && !REDUCED) {
      this.activeRing.material.opacity = 0.55 + Math.sin(t * 3) * 0.25;
    }

    this._stepParticles();
    this.renderer.render(this.scene, this.camera);
    this._placeLabels();
  }

  // ── Labels (HTML projected onto the felt) ──
  setLabel(key, worldPos, html, className = '') {
    let entry = this.labels.get(key);
    if (!entry) {
      const el = document.createElement('div');
      el.className = 'felt-label';
      this.labelLayer.appendChild(el);
      entry = { el };
      this.labels.set(key, entry);
      requestAnimationFrame(() => el.classList.add('shown'));
    }
    entry.pos = worldPos;
    if (entry.html !== html) { entry.el.innerHTML = html; entry.html = html; }
    entry.el.className = `felt-label shown ${className}`;
  }
  removeLabel(key) {
    const e = this.labels.get(key);
    if (!e) return;
    e.el.remove();
    this.labels.delete(key);
  }
  clearLabels(prefix = '') {
    for (const k of [...this.labels.keys()]) if (k.startsWith(prefix)) this.removeLabel(k);
  }
  _placeLabels() {
    const w = innerWidth, h = innerHeight;
    const v = new THREE.Vector3();
    for (const { el, pos } of this.labels.values()) {
      v.copy(pos).project(this.camera);
      el.style.transform = `translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px) translate(-50%, -50%)`;
    }
  }

  // ── Active hand ring ──
  setActive(seat, h, k) {
    const ring = this.activeRing;
    if (seat == null) {
      ring.userData.on = false;
      tween({ duration: 0.25, update: p => { ring.material.opacity *= (1 - p); } });
      return;
    }
    const f = this._handFrame(seat, h, k);
    const to = f.origin.clone().addScaledVector(f.outward, 0.05);
    const from = ring.position.clone();
    const fromYaw = ring.rotation.z;
    const first = !ring.userData.on;
    ring.userData.on = true;
    if (first) {
      ring.position.set(to.x, 0.004, to.z);
      ring.rotation.z = f.yaw;
      tween({ duration: 0.3, update: p => { ring.material.opacity = p * 0.6; } });
    } else {
      tween({ duration: 0.45, update: p => {
        ring.position.set(from.x + (to.x - from.x) * p, 0.004, from.z + (to.z - from.z) * p);
        ring.rotation.z = fromYaw + (f.yaw - fromYaw) * p;
      } });
    }
  }

  // ── Cards ──
  _flight(card, toPos, toYaw, faceUp, delay, duration = 0.62) {
    const g = card.mesh;
    const from = g.position.clone();
    const fromYaw = g.rotation.y;
    const fromFlip = g.rotation.z;
    const toFlip = faceUp ? 0 : Math.PI;
    const jitter = (Math.random() - 0.5) * 0.05;
    const lift = from.distanceTo(toPos) * 0.12 + 0.15;
    return tween({
      duration, delay, easing: ease.outCubic,
      update: p => {
        g.position.lerpVectors(from, toPos, p);
        g.position.y += Math.sin(p * Math.PI) * lift;
        g.rotation.y = fromYaw + (toYaw + jitter - fromYaw) * p;
        g.rotation.z = fromFlip + (toFlip - fromFlip) * Math.min(1, p * 1.25);
      },
    });
  }

  _flip(card, faceUp, delay) {
    const g = card.mesh;
    const from = g.rotation.z, to = faceUp ? 0 : Math.PI;
    const y0 = g.position.y;
    return tween({
      duration: 0.5, delay, easing: ease.inOutCubic,
      update: p => {
        g.rotation.z = from + (to - from) * p;
        g.position.y = y0 + Math.sin(p * Math.PI) * 0.35;
      },
    });
  }

  /**
   * Bring the 3D table in line with a serialized game state.
   * New cards are dealt from the shoe; moved cards slide; revealed cards flip.
   */
  async sync(state, { stagger = 0.2, onReveal } = {}) {
    const revealed = cd => () => onReveal?.(cd);
    const targets = [];
    if (state.dealer) {
      const n = state.dealer.cards.length;
      state.dealer.cards.forEach((cd, i) => targets.push({
        key: `d:${i}`, group: 'd', cd, faceUp: !cd.hidden, order: [i, 99],
        ...this._dealerTarget(i, n),
      }));
    }
    state.seats.forEach((hands, s) => {
      hands.forEach((hand, h) => {
        hand.cards.forEach((cd, i) => targets.push({
          key: `s${s}:${h}:${i}`, group: `s${s}`, cd, faceUp: true, order: [i, s * 10 + h],
          ...this._cardTarget(s, h, hands.length, i, hand.cards.length),
        }));
      });
    });

    const idOf = cd => (cd.hidden ? 'hidden' : cd.rank + cd.suit);
    const unused = new Set(this.cards);
    const matched = new Map();
    // pass 1: same slot, same card (or a hidden card being revealed)
    for (const t of targets) {
      const c = [...unused].find(c => c.key === t.key && (c.id === idOf(t.cd) || (t.group === 'd' && c.id === 'hidden')));
      if (c) { matched.set(t, c); unused.delete(c); }
    }
    // pass 2: same card anywhere in the same group (splits)
    for (const t of targets) {
      if (matched.has(t)) continue;
      const c = [...unused].find(c => c.group === t.group && c.id === idOf(t.cd));
      if (c) { matched.set(t, c); unused.delete(c); }
    }
    for (const c of unused) this._discard(c);
    this.cards = this.cards.filter(c => !unused.has(c));

    const jobs = [];
    const fresh = targets.filter(t => !matched.has(t))
      .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
    let flips = 0;

    for (const [t, c] of matched) {
      const id = idOf(t.cd);
      if (c.id === 'hidden' && id !== 'hidden') {
        c.mesh.userData.front.material = this._faceMat(t.cd.rank, t.cd.suit);
        c.id = id;
        c.faceUp = true;
        jobs.push(this._flip(c, true, 0).then(revealed(t.cd)));
        flips++;
      }
      c.key = t.key;
      if (c.mesh.position.distanceTo(t.pos) > 0.01) {
        jobs.push(this._flight(c, t.pos, t.yaw, c.faceUp, 0.05, 0.5));
      }
    }

    const start = flips ? 0.55 : 0;
    fresh.forEach((t, k) => {
      const mesh = this._makeCard(t.cd);
      mesh.position.copy(SHOE_POS);
      mesh.rotation.set(0, -0.5, Math.PI);
      const c = { key: t.key, group: t.group, id: idOf(t.cd), mesh, faceUp: t.faceUp };
      this.cards.push(c);
      const flight = this._flight(c, t.pos, t.yaw, t.faceUp, start + k * stagger);
      jobs.push(t.faceUp ? flight.then(revealed(t.cd)) : flight);
    });

    if (state.mode === 'bankroll' && state.phase !== 'BETTING') this._syncHandChips(state);
    await Promise.all(jobs);
  }

  _discard(c, delay = 0) {
    const g = c.mesh;
    const to = DISCARD_POS.clone().setY(0.05 + this.discardCount * 0.0025);
    this.discardCount++;
    return this._flight(c, to, 0.5, false, delay, 0.55).then(() => {
      this.scene.remove(g);
      this._updateDiscardPile();
    });
  }

  _updateDiscardPile() {
    const h = Math.max(0.004, this.discardCount * 0.0025);
    this.discardPile.visible = this.discardCount > 0;
    this.discardPile.scale.y = h;
    this.discardPile.position.y = h / 2 + 0.04;
  }

  resetDiscard() {
    this.discardCount = 0;
    this._updateDiscardPile();
  }

  async clearRound() {
    this.setActive(null);
    this.clearLabels();
    const jobs = this.cards.map((c, i) => this._discard(c, i * 0.04));
    this.cards = [];
    for (const key of [...this.chipStacks.keys()]) this._removeStack(key);
    await Promise.all(jobs);
  }

  // ── Chips ──
  static breakdown(amount) {
    const out = [];
    for (const d of CHIP_DENOMS) {
      while (amount >= d.v && out.length < 24) { out.push(d.v); amount -= d.v; }
    }
    return out;
  }

  _stackPos(key) {
    // key: "s:h:part" — bet spot for hand h of seat s (part 1 = double)
    const [sStr, hStr, part] = key.split(':');
    const s = Number(sStr), h = Number(hStr);
    const k = this._handCounts?.[s] || 1;
    let pos;
    if (k === 1) {
      const { x, z } = this._betSpots()[s];
      pos = new THREE.Vector3(x, 0, z);
    } else {
      const f = this._handFrame(s, h, k);
      pos = f.origin.clone().addScaledVector(f.outward, 1.08);
    }
    if (part === '1' || part === 'win') {
      // doubled chips sit to the right of the bet, winnings to the left
      const theta = this._seatAngles(this.numSeats)[s];
      const side = part === '1' ? 0.52 : -0.52;
      pos.add(new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta)).multiplyScalar(side));
    }
    return pos;
  }

  _setStack(key, value, { from = null, animate = true } = {}) {
    const chips = Table3D.breakdown(value);
    const old = this.chipStacks.get(key);
    const base = this._stackPos(key);
    const oldVals = old ? old.meshes.map(m => m.userData.v) : [];
    const keepPrefix = old && oldVals.every((v, i) => chips[i] === v);
    if (old && !keepPrefix) this._removeStack(key, false);
    const stack = keepPrefix ? old : { meshes: [], value };
    stack.value = value;
    this.chipStacks.set(key, stack);
    const jobs = [];
    // reposition existing chips (layout can change on split)
    stack.meshes.forEach((m, i) => {
      const to = base.clone().setY(0.03 + i * 0.056);
      if (m.position.distanceTo(to) > 0.01) {
        const f = m.position.clone();
        jobs.push(tween({ duration: 0.4, update: p => m.position.lerpVectors(f, to, p) }));
      }
    });
    for (let i = stack.meshes.length; i < chips.length; i++) {
      const m = new THREE.Mesh(this.chipGeo, this.chipMats.get(chips[i]));
      m.userData.v = chips[i];
      m.castShadow = true; m.receiveShadow = true;
      m.rotation.y = Math.random() * Math.PI;
      const to = base.clone().setY(0.03 + i * 0.056);
      to.x += (Math.random() - 0.5) * 0.02; to.z += (Math.random() - 0.5) * 0.02;
      this.scene.add(m);
      stack.meshes.push(m);
      if (!animate) { m.position.copy(to); continue; }
      const start = from ? from.clone().setY(0.4) : to.clone().setY(1.4);
      m.position.copy(start);
      const delay = (i - oldVals.length) * 0.05;
      jobs.push(tween({
        duration: from ? 0.55 : 0.4, delay, easing: from ? ease.outCubic : ease.outBack,
        update: p => {
          m.position.lerpVectors(start, to, p);
          if (from) m.position.y += Math.sin(p * Math.PI) * 0.5;
        },
      }));
    }
    return Promise.all(jobs);
  }

  _removeStack(key, animate = true) {
    const st = this.chipStacks.get(key);
    if (!st) return Promise.resolve();
    this.chipStacks.delete(key);
    if (!animate) { st.meshes.forEach(m => this.scene.remove(m)); return Promise.resolve(); }
    return Promise.all(st.meshes.map(m => {
      const f = m.position.clone();
      return tween({ duration: 0.3, update: p => { m.position.y = f.y + p * 0.2; m.scale.setScalar(1 - p); } })
        .then(() => this.scene.remove(m));
    }));
  }

  /** Betting phase: one stack per seat. */
  setBetPreview(bets) {
    this._handCounts = bets.map(() => 1);
    bets.forEach((b, s) => {
      if (b > 0) this._setStack(`${s}:0:0`, b);
      else this._removeStack(`${s}:0:0`);
    });
  }

  _syncHandChips(state) {
    this._handCounts = state.seats.map(h => h.length);
    const live = new Set();
    state.seats.forEach((hands, s) => hands.forEach((hand, h) => {
      const base = hand.doubled ? hand.bet / 2 : hand.bet;
      const k0 = `${s}:${h}:0`;
      live.add(k0);
      // a split hand's chips come from the original stack's spot
      const from = !this.chipStacks.has(k0) && h > 0 ? this._stackPos(`${s}:0:0`) : null;
      this._setStack(k0, base, { from });
      if (hand.doubled) {
        const k1 = `${s}:${h}:1`;
        live.add(k1);
        this._setStack(k1, base);
      }
    }));
    for (const k of [...this.chipStacks.keys()]) if (!live.has(k)) this._removeStack(k);
  }

  /** Pay or collect each hand's chips after settlement. */
  async settleChips(result) {
    const jobs = [];
    const rack = RACK_POS.clone();
    const toPlayer = key => {
      const p = this._stackPos(key);
      return p.add(new THREE.Vector3(p.x * 0.08, 0, 4));
    };
    const moveStack = (key, dest, delay) => {
      const st = this.chipStacks.get(key);
      if (!st) return;
      this.chipStacks.delete(key);
      st.meshes.forEach((m, i) => {
        const f = m.position.clone();
        const to = dest.clone().setY(0.05 + i * 0.02);
        jobs.push(tween({
          duration: 0.6, delay: delay + i * 0.02, easing: ease.inOutCubic,
          update: p => { m.position.lerpVectors(f, to, p); m.position.y += Math.sin(p * Math.PI) * 0.4; },
        }).then(() => this.scene.remove(m)));
      });
    };

    let step = 0;
    result.seat_results.forEach((hands, s) => hands.forEach((hr, h) => {
      const keys = [`${s}:${h}:0`, `${s}:${h}:1`].filter(k => this.chipStacks.has(k));
      const d = step++ * 0.15;
      if (hr.payout < 0) {
        keys.forEach(k => moveStack(k, rack, d));
      } else if (hr.payout > 0) {
        const winKey = `${s}:${h}:win`;
        this.chipStacks.delete(winKey);
        const pay = this._setStack(winKey, hr.payout, { from: rack });
        jobs.push(pay.then(() => wait(0.7)).then(() => {
          [...keys, winKey].forEach(k => moveStack(k, toPlayer(k), 0));
        }));
      } else {
        jobs.push(wait(0.6).then(() => keys.forEach(k => moveStack(k, toPlayer(k), 0))));
      }
    }));
    await Promise.all(jobs);
    await wait(0.7);
  }

  // ── Blackjack sparkle ──
  burst(seat, h, k) {
    if (REDUCED) return;
    const f = this._handFrame(seat, h, k);
    const n = 90;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3);
    const vel = [];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = f.origin.x; pos[i * 3 + 1] = 0.1; pos[i * 3 + 2] = f.origin.z;
      const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 1.6;
      vel.push(new THREE.Vector3(Math.cos(a) * sp * 0.6, 2 + Math.random() * 2.5, Math.sin(a) * sp * 0.6));
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: '#f1d28a', size: 0.07, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    this.scene.add(pts);
    this.particles.push({ pts, vel, born: performance.now() });
  }
  _stepParticles() {
    const now = performance.now();
    this.particles = this.particles.filter(p => {
      const age = (now - p.born) / 1000;
      const a = p.pts.geometry.attributes.position;
      for (let i = 0; i < p.vel.length; i++) {
        p.vel[i].y -= 0.09;
        a.setXYZ(i, a.getX(i) + p.vel[i].x * 0.016, Math.max(0.02, a.getY(i) + p.vel[i].y * 0.016), a.getZ(i) + p.vel[i].z * 0.016);
      }
      a.needsUpdate = true;
      p.pts.material.opacity = Math.max(0, 1 - age / 1.6);
      if (age > 1.6) { this.scene.remove(p.pts); p.pts.geometry.dispose(); return false; }
      return true;
    });
  }
}
