import { Table3D } from './table3d.js';

const $ = id => document.getElementById(id);

const Game = {
  id: null,
  mode: 'practice',
  numSeats: 1,
  state: null,
  busy: false,
  bets: [],
  lastBets: [],
};

const table = new Table3D($('scene'), $('labels'));

// ─── API ──────────────────────────────────────────────────────────────────
async function api(endpoint, body = null) {
  const opts = { method: body !== null ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' } };
  if (body !== null) opts.body = JSON.stringify(body);
  let res, data;
  try {
    res = await fetch(endpoint, opts);
    data = await res.json();
  } catch {
    showError("Can't reach the game server. Check that it's running, then try again.");
    throw new Error('network');
  }
  if (!res.ok) {
    showError(data.error || 'The server rejected that request.');
    throw new Error(data.error);
  }
  return data;
}

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const money = n => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;
const setScreen = name => { document.body.dataset.screen = name; };

// ─── Feedback, notices, announcements ─────────────────────────────────────
let fbTimer = null;
function showFeedbackHTML(html, cls, ms) {
  const el = $('feedback');
  el.className = `feedback ${cls}`;
  el.innerHTML = html;
  requestAnimationFrame(() => el.classList.add('shown'));
  clearTimeout(fbTimer);
  fbTimer = setTimeout(() => el.classList.remove('shown'), ms);
}
function hideFeedback() { $('feedback').classList.remove('shown'); }
function showError(msg) { showFeedbackHTML(`<div class="fb-title">${msg}</div>`, 'error', 5000); }

function showStrategy(fb) {
  const chose = fb.player_action_name.toLowerCase();
  const right = fb.correct_action_name.toLowerCase();
  if (fb.was_correct) {
    showFeedbackHTML(
      `<div class="fb-title">${capitalize(chose)} was the right play</div><div class="fb-reason">${fb.reason}</div>`,
      'good', 3200);
  } else {
    showFeedbackHTML(
      `<div class="fb-title">Basic strategy says ${right}. You chose ${chose}.</div><div class="fb-reason">${fb.reason}</div>`,
      'bad', 6000);
  }
}
const capitalize = s => s.charAt(0).toUpperCase() + s.slice(1);

let noticeTimer = null;
function notice(text) {
  const el = $('notice');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { el.hidden = true; }, 3800);
}

function announce(text) { $('sr-status').textContent = text; }

// ─── HUD ──────────────────────────────────────────────────────────────────
let lastBankroll = null;
function updateHud(state) {
  const bankrollStat = $('stat-bankroll');
  bankrollStat.hidden = state.mode !== 'bankroll';
  if (state.mode === 'bankroll') {
    const el = $('bankroll-value');
    el.textContent = money(state.bankroll);
    if (lastBankroll !== null && lastBankroll !== state.bankroll) {
      el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
    }
    lastBankroll = state.bankroll;
  }
  if (state.total_decisions > 0) {
    $('accuracy-value').textContent = `${Math.round(state.strategy_accuracy)}%`;
    $('accuracy-value').classList.remove('empty');
    $('accuracy-label').textContent = `${state.correct_decisions} of ${state.total_decisions} correct`;
  } else {
    $('accuracy-value').textContent = '—';
    $('accuracy-value').classList.add('empty');
    $('accuracy-label').textContent = 'Strategy accuracy';
  }
}

// ─── Labels on the felt ───────────────────────────────────────────────────
function handTotalHTML(hand) {
  if (hand.is_blackjack) return '<span class="total bj">Blackjack</span>';
  if (hand.is_busted) return `<span class="total bust">Bust<small>${hand.total}</small></span>`;
  return `<span class="total">${hand.total}${hand.is_soft ? '<small>soft</small>' : ''}</span>`;
}

function applyState(state, outcomes = null) {
  Game.state = state;
  updateHud(state);

  const live = new Set();
  const playing = state.phase === 'PLAYER_TURN';
  state.seats.forEach((hands, s) => hands.forEach((hand, h) => {
    const key = `h:${s}:${h}`;
    live.add(key);
    const active = playing && s === state.active_seat && h === state.active_hand_idx;
    let html = handTotalHTML(hand);
    if (outcomes) {
      const hr = outcomes[s][h];
      // The total pill already says "Bust" / "Blackjack", so the outcome tag adds what's new
      const words = { win: 'Win', blackjack: 'Paid 3 to 2', lose: 'Lose', bust: '', push: 'Push' };
      const amount = state.mode === 'bankroll' && hr.payout !== 0 ? `${hr.payout > 0 ? '+' : ''}${money(hr.payout)}` : '';
      const text = [words[hr.outcome], amount].filter(Boolean).join(' ');
      if (text) html += `<span class="outcome ${hr.outcome}">${text}</span>`;
    } else if (state.mode === 'bankroll') {
      html += `<span class="bet-tag">${money(hand.bet)}${hand.doubled ? ' doubled' : ''}</span>`;
    }
    const cls = active ? 'active' : (playing && !(s === state.active_seat && h === state.active_hand_idx) ? 'dim' : '');
    table.setLabel(key, table.handLabelPos(s, h, hands.length), html, cls);
  }));
  for (const key of [...table.labels.keys()]) {
    if (key.startsWith('h:') && !live.has(key)) table.removeLabel(key);
  }

  const d = state.dealer;
  if (d) {
    let html;
    if (d.total === undefined) {
      const up = d.cards[0];
      html = `<span class="total">${up.rank}<small>showing</small></span>`;
    } else {
      html = handTotalHTML(d);
    }
    table.setLabel('dealer', table.dealerLabelPos(), html);
  }

  if (playing) {
    table.setActive(state.active_seat, state.active_hand_idx, state.seats[state.active_seat].length);
  } else {
    table.setActive(null);
  }
  renderButtons(state);
}

function renderButtons(state) {
  const can = state.phase === 'PLAYER_TURN' && !Game.busy;
  $('btn-hit').disabled = !can;
  $('btn-stand').disabled = !can;
  $('btn-double').disabled = !can || !state.active_can_double;
  $('btn-split').disabled = !can || !state.active_can_split;
}

function describe(state) {
  if (state.phase !== 'PLAYER_TURN') return '';
  const hand = state.seats[state.active_seat][state.active_hand_idx];
  const where = state.num_seats > 1 || state.seats[state.active_seat].length > 1
    ? `Hand ${state.active_seat + 1}${state.seats[state.active_seat].length > 1 ? `, split ${state.active_hand_idx + 1}` : ''}: ` : '';
  return `${where}${hand.is_soft ? 'soft ' : ''}${hand.total}. Dealer shows ${state.dealer.cards[0].rank}.`;
}

// ─── Flow ─────────────────────────────────────────────────────────────────
async function startGame(mode = Game.mode, seats = Game.numSeats) {
  Game.id = uuid();
  Game.mode = mode;
  Game.numSeats = seats;
  lastBankroll = null;
  let data;
  try {
    data = await api('/api/new-game', { game_id: Game.id, mode, num_seats: seats });
  } catch { return; }
  setScreen('transit');
  table.setSeats(seats);
  table.resetDiscard();
  updateHud(data.state);
  await table.sitDown(mode === 'bankroll' ? 'betting' : 'play');
  if (mode === 'bankroll') enterBetting(data.state);
  else await dealRound();
}

// Betting
function enterBetting(state) {
  Game.state = state;
  const bankroll = state.bankroll;
  let bets = Game.lastBets.length === Game.numSeats ? [...Game.lastBets] : Array(Game.numSeats).fill(25);
  if (bets.reduce((a, b) => a + b, 0) > bankroll) bets = Array(Game.numSeats).fill(0);
  Game.bets = bets;

  const wrap = $('bet-seats');
  wrap.innerHTML = '';
  for (let s = 0; s < Game.numSeats; s++) {
    const seat = document.createElement('div');
    seat.className = 'bet-seat';
    seat.innerHTML = `
      <div class="bet-seat-head">
        ${Game.numSeats > 1 ? `<span class="bet-seat-name">Hand ${s + 1}</span>` : ''}
        <span class="bet-seat-amount" id="bet-amount-${s}"></span>
      </div>
      <div class="chips">
        ${[5, 25, 100, 500].map(v => `<button type="button" class="chip-btn" data-seat="${s}" data-v="${v}" aria-label="Add $${v} to hand ${s + 1}">${v}</button>`).join('')}
        <button type="button" class="chip-clear" data-seat="${s}" data-clear>Clear</button>
      </div>`;
    wrap.appendChild(seat);
  }
  table.setBetPreview(Game.bets);
  renderBets();
  setScreen('betting');
  if (table.view !== 'betting') table.sitDown('betting', 0.8);
}

function renderBets() {
  const bankroll = Game.state.bankroll;
  const total = Game.bets.reduce((a, b) => a + b, 0);
  Game.bets.forEach((b, s) => { $(`bet-amount-${s}`).textContent = money(b); });
  document.querySelectorAll('.chip-btn').forEach(btn => { btn.disabled = total + Number(btn.dataset.v) > bankroll; });
  $('bet-total').textContent = Game.bets.some(b => b === 0)
    ? (Game.numSeats > 1 ? 'Every hand needs a bet' : 'Tap a chip to bet')
    : `${money(total)} on the table, ${money(bankroll - total)} behind`;
  $('btn-deal').disabled = Game.bets.some(b => b === 0);
}

$('bet-seats').addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const s = Number(btn.dataset.seat);
  if (btn.hasAttribute('data-clear')) Game.bets[s] = 0;
  else Game.bets[s] += Number(btn.dataset.v);
  table.setBetPreview(Game.bets);
  renderBets();
});

async function placeBetsAndDeal() {
  if (Game.busy || Game.bets.some(b => b === 0)) return;
  try {
    await api('/api/bet', { game_id: Game.id, bets: Game.bets });
  } catch { return; }
  Game.lastBets = [...Game.bets];
  setScreen('dealer');
  await table.sitDown('play', 0.7);
  await dealRound();
}

async function dealRound() {
  Game.busy = true;
  hideFeedback();
  setScreen('dealer');
  let data;
  try {
    data = await api('/api/deal', { game_id: Game.id });
  } catch {
    Game.busy = false;
    if (Game.mode === 'bankroll') setScreen('betting');
    return;
  }
  if (data.state.reshuffled) {
    table.resetDiscard();
    notice('Shoe reshuffled. The count starts again at zero.');
    shownCount.running = 0;
    if (countOpen()) renderCount();
  }
  await syncTable(data.state, { stagger: 0.2 });
  Game.busy = false;
  applyState(data.state);

  if (data.state.phase === 'DEALER_TURN') {
    await finishRound();
  } else {
    setScreen('playing');
    announce(describe(data.state));
  }
}

async function takeAction(action) {
  const state = Game.state;
  if (Game.busy || !state || state.phase !== 'PLAYER_TURN') return;
  if (action === 'd' && !state.active_can_double) return;
  if (action === 'p' && !state.active_can_split) return;
  Game.busy = true;
  renderButtons(state);

  let data;
  try {
    data = await api('/api/action', { game_id: Game.id, action });
  } catch {
    Game.busy = false;
    renderButtons(state);
    return;
  }
  if (data.strategy_feedback) showStrategy(data.strategy_feedback);
  await syncTable(data.state, { stagger: 0.22 });
  Game.busy = false;
  applyState(data.state);

  if (data.state.phase === 'DEALER_TURN') {
    // Let the player's last card settle before the dealer turns the hole card
    Game.busy = true;
    await new Promise(r => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450));
    await finishRound();
  } else announce(describe(data.state));
}

async function finishRound() {
  Game.busy = true;
  setScreen('dealer');
  table.setActive(null);
  let data;
  try {
    data = await api('/api/finish-round', { game_id: Game.id });
  } catch { Game.busy = false; return; }

  // Reveal the hole card, then each dealer draw with a beat between
  await syncTable(data.state, { stagger: 0.6 });
  const { result, state } = data;

  // Hold the bankroll display until the chips have moved
  const shown = { ...state, bankroll: Game.state.bankroll };
  applyState(Game.mode === 'bankroll' ? shown : state, result.seat_results);

  result.seat_results.forEach((hands, s) => hands.forEach((hr, h) => {
    if (hr.outcome === 'blackjack') table.burst(s, h, hands.length);
  }));
  if (state.mode === 'bankroll') await table.settleChips(result);
  updateHud(state);
  Game.state = state;
  Game.busy = false;

  // Round summary
  const all = result.seat_results.flat();
  const checks = all.flatMap(hr => hr.strategy_checks);
  const right = checks.filter(c => c.was_correct).length;
  const parts = [];
  if (state.mode === 'bankroll') {
    const net = all.reduce((a, hr) => a + hr.payout, 0);
    parts.push(net > 0 ? `<strong>You won ${money(net)}.</strong>` : net < 0 ? `<strong>You lost ${money(-net)}.</strong>` : '<strong>You broke even.</strong>');
  }
  parts.push(checks.length
    ? `${right} of ${checks.length} decision${checks.length === 1 ? '' : 's'} matched basic strategy.`
    : 'No decisions to make this round.');
  $('round-summary').innerHTML = parts.join(' ');
  const dealer = result.dealer_hand;
  announce(`Dealer ${dealer.is_blackjack ? 'has blackjack' : dealer.is_busted ? `busts with ${dealer.total}` : `has ${dealer.total}`}. ${$('round-summary').textContent}`);

  if (state.mode === 'bankroll' && state.bankroll <= 0) {
    $('broke-detail').textContent = `You played ${state.hands_played} hands and got ${state.correct_decisions} of ${state.total_decisions} decisions right.`;
    setScreen('broke');
    $('btn-restart').focus();
  } else {
    setScreen('roundover');
    $('btn-next').focus({ preventScroll: true });
  }
}

async function nextHand() {
  if (Game.busy) return;
  Game.busy = true;
  hideFeedback();
  setScreen('transit');
  await table.clearRound();
  let data;
  try {
    data = await api('/api/next-round', { game_id: Game.id });
  } catch { Game.busy = false; setScreen('roundover'); return; }
  Game.busy = false;
  Game.state = data.state;
  if (Game.mode === 'bankroll') enterBetting(data.state);
  else await dealRound();
}

async function leaveTable() {
  if (Game.busy) return;
  closeCount();
  hideFeedback();
  setScreen('transit');
  await table.clearRound();
  table.startIntro();
  setScreen('setup');
  $('btn-start').focus({ preventScroll: true });
}

// ─── Count ────────────────────────────────────────────────────────────────
function closeCount() {
  $('count-popover').hidden = true;
  $('btn-count').setAttribute('aria-expanded', 'false');
}
// What the popover is showing; nudged card by card as cards land, then
// reconciled with the server once each animation finishes.
const shownCount = { running: 0, decks: 6 };
let countSeq = 0;
const countOpen = () => !$('count-popover').hidden;
const HILO = { '2': 1, '3': 1, '4': 1, '5': 1, '6': 1, '10': -1, J: -1, Q: -1, K: -1, A: -1 };

const signed = n => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : '0');

// Re-render the popover; any number whose text changed gets a brief pulse
function renderCount() {
  const { running, decks } = shownCount;
  const tc = decks > 0 ? running / decks : 0;
  const set = (id, val, sign) => {
    const el = $(id);
    const changed = el.textContent !== val;
    el.textContent = val;
    el.classList.toggle('pos', sign > 0);
    el.classList.toggle('neg', sign < 0);
    if (changed && countOpen()) {
      el.classList.remove('bump');
      void el.offsetWidth; // restart the animation
      el.classList.add('bump');
    }
  };
  set('count-running', signed(running), running);
  set('count-true', signed(Number(tc.toFixed(1))), tc);
  set('count-decks', decks.toFixed(1), 0);
}

// A small +1 / −1 that floats up off the running count
function floatDelta(delta) {
  const host = $('count-running').parentElement;
  const el = document.createElement('span');
  el.className = `count-delta ${delta > 0 ? 'pos' : 'neg'}`;
  el.textContent = signed(delta);
  el.addEventListener('animationend', () => el.remove());
  host.appendChild(el);
}

// Called by the table as each face-up card lands or the hole card flips
function onCardRevealed(cd) {
  if (!countOpen()) return;
  countSeq++; // a refresh sent before this card would be stale now
  const delta = HILO[cd.rank] || 0;
  shownCount.running += delta;
  shownCount.decks = Math.max(0, shownCount.decks - 1 / 52);
  if (delta) floatDelta(delta);
  renderCount();
}

async function refreshCount() {
  const seq = ++countSeq;
  let data;
  try { data = await api(`/api/count?game_id=${Game.id}`); } catch { return false; }
  if (seq !== countSeq) return false;
  shownCount.running = data.running_count;
  shownCount.decks = data.decks_remaining;
  renderCount();
  return true;
}

// Sync the table, keeping an open count popover live as cards land
async function syncTable(state, opts) {
  await table.sync(state, { ...opts, onReveal: onCardRevealed });
  if (countOpen()) refreshCount();
}

async function toggleCount() {
  if (countOpen()) { closeCount(); return; }
  if (!(await refreshCount())) return;
  $('count-popover').hidden = false;
  $('btn-count').setAttribute('aria-expanded', 'true');
}

// ─── Wiring ───────────────────────────────────────────────────────────────
function initSegmented(id, onChange) {
  const group = $(id);
  group.addEventListener('click', e => {
    const btn = e.target.closest('.seg');
    if (!btn) return;
    group.querySelectorAll('.seg').forEach(b => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
    onChange(btn.dataset.value);
  });
}
initSegmented('mode-toggle', v => { Game.mode = v; });
initSegmented('seats-toggle', v => { Game.numSeats = Number(v); });

$('btn-start').addEventListener('click', () => startGame());
$('btn-deal').addEventListener('click', placeBetsAndDeal);
$('btn-next').addEventListener('click', nextHand);
$('btn-leave').addEventListener('click', leaveTable);
$('btn-count').addEventListener('click', toggleCount);
$('btn-restart').addEventListener('click', () => { Game.lastBets = []; startGame('bankroll', Game.numSeats); });
document.querySelectorAll('.act').forEach(btn => btn.addEventListener('click', () => takeAction(btn.dataset.action)));

const KEY_ACTIONS = { h: 'btn-hit', s: 'btn-stand', d: 'btn-double', p: 'btn-split' };
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const screen = document.body.dataset.screen;
  const key = e.key.toLowerCase();
  const onButton = e.target instanceof HTMLButtonElement;

  if (key === 'escape') { closeCount(); return; }
  if (key === 'c' && ['playing', 'dealer', 'roundover', 'betting'].includes(screen)) { toggleCount(); return; }

  if (screen === 'playing' && KEY_ACTIONS[key]) {
    const btn = $(KEY_ACTIONS[key]);
    if (btn.disabled) return;
    btn.classList.add('pressed');
    setTimeout(() => btn.classList.remove('pressed'), 160);
    takeAction(btn.dataset.action);
    return;
  }
  if (key === 'enter' && !onButton) {
    if (screen === 'betting') placeBetsAndDeal();
    else if (screen === 'roundover') nextHand();
  }
});

// ─── Boot ─────────────────────────────────────────────────────────────────
(async () => {
  try {
    await table.init();
  } catch (err) {
    console.error(err);
    $('veil').querySelector('span').textContent = "This browser couldn't start WebGL, which the table needs. Try a current version of Chrome, Firefox or Safari.";
    return;
  }
  table.startIntro();
  setScreen('setup');
  $('btn-start').focus({ preventScroll: true });
})();
