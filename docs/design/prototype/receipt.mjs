// Hand receipts: result, net per player, seeds, a real deck check, every hole card, and the free rabbit hunt.
import { deriveDeck, sha256Hex } from './engine.mjs';
import { cardEl } from './view.mjs';

const $ = (id) => document.getElementById(id);
const MAX_RECEIPTS = 10;
const RAKE_NOTE = 'Prototype rake rule: 5%, capped at 3 big blinds, none if no flop. The real rate is not set.';

const potLabel = (k, count) => (k === 0 ? 'Main' : count === 2 ? 'Side' : `Side ${k}`);
const short =(hex) => (hex.length > 20 ? `${hex.slice(0, 10)}…${hex.slice(-8)}` : hex);

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function kv(label, value) {
  const row = node('div', 'tp-kv');
  row.append(node('span', '', label), node('span', '', value));
  return row;
}

function cardsRow(codes, extraClass = '') {
  const row = node('div', 'rc-cards ' + extraClass);
  for (const c of codes) row.append(cardEl(c));
  return row;
}

export function createReceipts({ fmt }) {
  const list = [];
  let shown = null;
  let pinned = false;
  const panel = $('receipt');

  const setOpen = (open) => {
    panel.hidden = !open;
    if (!open) shown = null;
  };

  async function verify(rec, out, btn) {
    btn.disabled = true;
    out.textContent = 'Recomputing the deck from the revealed seeds…';
    const derived = await deriveDeck(rec.serverSeed, rec.playerSeeds);
    const commitment = await sha256Hex(rec.serverSeed);
    const holesOk = rec.dealOrder.every((o, k) => derived[k] === rec.hole[o.seat][o.cardIndex]);
    const offset = rec.dealOrder.length;
    const boardOk = rec.board.every((c, i) => derived[offset + i] === c);
    const rabbitOk = rec.rabbit.every((c, i) => derived[offset + rec.board.length + i] === c);
    const ok = commitment === rec.commitment && holesOk && boardOk && rabbitOk;
    out.className = 'rc-verify ' + (ok ? 'c-mint' : 'c-coral');
    out.textContent = ok ? 'The deck matches the commitment.' : 'The deck does not match the commitment. This is a prototype bug.';
    btn.disabled = false;
  }

  function render(rec) {
    shown = rec;
    $('rc-title').textContent = `Hand #${rec.no.toLocaleString('en-US')}`;
    const body = $('rc-body');
    const sections = [];

    const result = node('div', 'rc-result');
    const lead = rec.winners[0];
    const multi = rec.pots.length > 1;
    const names = rec.winners.map((w) => rec.names[w.seat]).join(' and ');
    result.append(node('div', 't-h3', `${names} won ${fmt(rec.winners.reduce((s, w) => s + w.amount, 0n))}`));
    const potHands = rec.pots.map((p, k) => `${potLabel(k, rec.pots.length)} pot: ${p.handName ? p.handName.toLowerCase() : 'no showdown'}`).join('. ');
    result.append(node('div', 'c-2 t-small', multi ? potHands : lead.handName ? lead.handName : 'Everyone else folded.'));
    sections.push(result);

    const facts = node('div', 'rc-facts');
    facts.append(kv('Pot', fmt(rec.pot)), kv('Rake', fmt(rec.rake)), node('div', 't-small c-3', RAKE_NOTE), kv('Transactions', String(rec.txCount)), node('div', 't-small c-3', 'Settled by the contract.'));
    sections.push(facts);

    if (multi) {
      const pots = node('div', 'rc-pots');
      rec.pots.forEach((p, k) => {
        const box = node('div', 'rc-pot');
        box.append(kv(`${potLabel(k, rec.pots.length)} pot`, fmt(p.amount)));
        box.append(node('div', 't-small c-2', `Eligible: ${p.eligible.map((i) => rec.names[i]).join(', ')}`));
        const won = p.winners.map((w) => `${rec.names[w.seat]} ${fmt(w.amount)}`).join(', ');
        box.append(node('div', 't-small c-2', `Won by ${won}${p.rake > 0n ? ` (after ${fmt(p.rake)} rake)` : ''}`));
        pots.append(box);
      });
      sections.push(node('h3', 't-micro', 'Pots'), pots);
    }

    const net = node('div', 'rc-net');
    for (const i of rec.seatsIn) {
      const v = rec.net[i];
      const row = kv(rec.names[i], (v > 0n ? '+' : '') + fmt(v));
      row.lastChild.className = v > 0n ? 'c-mint' : v < 0n ? 'c-coral' : '';
      net.append(row);
    }
    sections.push(node('h3', 't-micro', 'Net per player'), net);

    const seeds = node('div', 'rc-seeds');
    const mono = (label, value) => {
      const row = kv(label, short(value));
      row.lastChild.title = value;
      row.lastChild.classList.add('mono');
      return row;
    };
    seeds.append(mono('Commitment', rec.commitment), mono('Server seed', rec.serverSeed));
    const more = node('details', 'rc-more');
    more.append(node('summary', 't-small c-2', `Player seeds (${rec.seatsIn.length})`));
    rec.seatsIn.forEach((i) => more.append(mono(`${rec.names[i]}`, rec.playerSeeds[i])));
    seeds.append(more);
    const btn = node('button', 'tp-btn small chain', 'Verify this hand');
    btn.type = 'button';
    const out = node('div', 'rc-verify c-2 t-small');
    out.setAttribute('role', 'status');
    btn.addEventListener('click', () => verify(rec, out, btn));
    sections.push(node('h3', 't-micro', 'Seeds'), seeds, btn, out);

    const cards = node('div', 'rc-hands');
    for (const i of rec.seatsIn) {
      const row = node('div', 'rc-hand');
      row.append(node('span', 'name', rec.names[i] + (rec.folded[i] ? ' (folded)' : '')), cardsRow(rec.hole[i]));
      cards.append(row);
    }
    sections.push(node('h3', 't-micro', 'All cards'), cards, node('p', 't-small c-2', 'Every card becomes public after the hand settles.'));

    const rabbit = node('div', 'rc-rabbit');
    rabbit.append(node('span', 'name', 'Rabbit hunt, free'));
    if (rec.rabbit.length) rabbit.append(cardsRow(rec.rabbit), node('span', 't-small c-3', 'The cards that would have come.'));
    else rabbit.append(node('span', 't-small c-3', 'The hand reached the river. Nothing was left to show.'));
    sections.push(rabbit);

    body.replaceChildren(...sections);
    renderList();
  }

  function renderList() {
    $('rc-list').replaceChildren(...list.map((rec) => {
      const b = node('button', 'rc-pick' + (rec === shown ? ' on' : ''), `#${rec.no}`);
      b.type = 'button';
      b.title = `Open the receipt for hand ${rec.no}`;
      b.addEventListener('click', () => { render(rec); setOpen(true); });
      return b;
    }));
  }

  $('rc-close').addEventListener('click', () => setOpen(false));
  $('btn-receipts').addEventListener('click', () => {
    if (!panel.hidden) setOpen(false);
    else if (list.length) { render(list[list.length - 1]); setOpen(true); }
  });
  $('rc-pin').addEventListener('click', () => {
    pinned = !pinned;
    $('rc-pin').setAttribute('aria-pressed', String(pinned));
    $('rc-pin').textContent = pinned ? 'Pinned' : 'Pin';
    $('rc-pin').classList.toggle('on', pinned);
  });

  return {
    add(rec) {
      list.push(rec);
      if (list.length > MAX_RECEIPTS) list.shift();
      // The table stays clear at hand end: the drawer opens by itself only when pinned.
      if (pinned) { render(rec); setOpen(true); }
      $('btn-receipts').classList.add('fresh');
    },
    // A new hand starts: the receipt never blocks it unless the player pinned it.
    nextHand() {
      if (!pinned) setOpen(false);
      $('btn-receipts').classList.remove('fresh');
    },
    isOpen: () => !panel.hidden,
  };
}
