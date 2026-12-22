// Simulated chain: every action and deal gets a transaction that steps through
// Signed, Sent, Included, Final on timers. Nothing here talks to a network.

export const STATES = ['signed', 'sent', 'included', 'final'];
const LABEL = { signed: 'Signed', sent: 'Sent', included: 'Included', final: 'Final' };
const TONE = { signed: 'c-3', sent: 'c-2', included: 'c-tel', final: 'c-mint' };
const STEP_MS = [[260, 520], [800, 1500], [1000, 1900]];
const VISIBLE_ROWS = 6;
const DIRECT_SEND_SECONDS = 8;

const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

export function createChain({ scale, isSlow, onChange, onStuck, onFinal, lists, counts }) {
  let nextId = 1;
  let txs = [];
  let handTotal = 0;
  const timers = new Set();

  function later(ms, fn) {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
  }

  function row(tx) {
    const el = document.createElement('div');
    el.className = 'chain-row';
    const name = document.createElement('span');
    name.textContent = tx.label;
    const state = document.createElement('span');
    state.className = 'chain-state ' + TONE[tx.state];
    state.append(LABEL[tx.state] + ' ');
    const seal = document.createElement('i');
    seal.className = 'tp-seal ' + (tx.state === 'signed' ? '' : tx.state);
    state.append(seal);
    el.append(name, state);
    return el;
  }

  function render() {
    for (const list of lists) {
      const rows = Number(list.dataset.rows || VISIBLE_ROWS);
      list.replaceChildren(...txs.slice(-rows).reverse().map(row));
    }
    for (const c of counts) c.textContent = `${txs.length} transaction${txs.length === 1 ? '' : 's'} so far. The relayer pays the fee.`;
  }

  function advance(tx, step) {
    if (step >= STATES.length - 1) return;
    later(between(STEP_MS[step]) * scale(), () => {
      if (tx.cancelled) return;
      if (step === 1 && tx.mine && tx.slow && !tx.direct) {
        tx.stuck = true;
        onStuck?.(tx, DIRECT_SEND_SECONDS);
        return;
      }
      tx.state = STATES[step + 1];
      onChange?.(tx);
      render();
      if (tx.state === 'final' && tx.settle) onFinal?.(tx);
      advance(tx, step + 1);
    });
  }

  return {
    newHand() {
      txs = [];
      render();
    },
    add(label, { mine = false, settle = false } = {}) {
      const tx = { id: nextId++, label, state: 'signed', mine, settle, slow: mine && isSlow(), stuck: false, direct: false };
      txs.push(tx);
      handTotal += 1;
      onChange?.(tx);
      render();
      advance(tx, 0);
      return tx;
    },
    // The player's own wallet sends the stuck action: it carries on to Included and Final.
    sendDirect(tx) {
      if (!tx || !tx.stuck) return false;
      tx.stuck = false;
      tx.direct = true;
      tx.label += ' (sent from your wallet)';
      tx.state = 'sent';
      onChange?.(tx);
      render();
      advance(tx, 1);
      return true;
    },
    count: () => txs.length,
    total: () => handTotal,
    cancelAll() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}
