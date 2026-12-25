"use client";

import type { DiscoveredWallet } from "@telcoinpoker/shared";
import { useSyncExternalStore } from "react";
import { buzz } from "../../lib/table/buzz";
import type { Felt, TableSettings } from "../../lib/table/settings";
import { wakeLockSupported } from "../../lib/table/useWakeLock";
import styles from "./Table.module.css";

const FELTS: { id: Felt; label: string }[] = [
  { id: "teal", label: "Teal" },
  { id: "green", label: "Green" },
  { id: "blue", label: "Blue" },
  { id: "wine", label: "Wine" },
  { id: "slate", label: "Slate" },
];

function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; label: string }[]; onPick: (v: T) => void }) {
  return (
    <div className={styles.settingRow} role="group" aria-label={label}>
      <span>{label}</span>
      <div className="tp-seg">
        {options.map((o) => (
          <button key={o.id} type="button" className={o.id === value ? "on" : ""} aria-pressed={o.id === value} onClick={() => onPick(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// Support never changes while the page is open. The server snapshot is false, so the first client render matches the server's.
const noChanges = (): (() => void) => () => undefined;
const unsupported = (): boolean => false;

export interface SettingsPanelProps {
  settings: TableSettings;
  onChange: (patch: Partial<TableSettings>) => void;
  wallets: DiscoveredWallet[];
  activeRdns: string | null;
  onChooseWallet: (rdns: string) => void;
  /** The table service holds seats, so auto top up can work. Without it the row shows only while the setting is on, to turn it off. */
  autoTopUpOffered?: boolean;
  /** The practice table: leaves out the rows that do nothing there (keeping the screen on, cards after a hand, auto top up). */
  practice?: boolean;
}

export function SettingsPanel({ settings, onChange, wallets, activeRdns, onChooseWallet, autoTopUpOffered = false, practice = false }: SettingsPanelProps) {
  const canVibrate = useSyncExternalStore(noChanges, buzz.supported, unsupported);
  const canKeepAwake = useSyncExternalStore(noChanges, wakeLockSupported, unsupported);
  return (
    <section className={`tp-panel ${styles.section}`} aria-label="Table settings" data-testid="settings">
      <h2 className="t-h3">Table settings</h2>
      <Seg label="Felt" value={settings.felt} options={FELTS} onPick={(felt) => onChange({ felt })} />
      <Seg label="Deck" value={settings.deck} options={[{ id: "4c", label: "Four-color" }, { id: "2c", label: "Two-color" }]} onPick={(deck) => onChange({ deck })} />
      <Seg label="Card size" value={settings.cards} options={[{ id: "s", label: "Small" }, { id: "m", label: "Medium" }, { id: "l", label: "Large" }]} onPick={(cards) => onChange({ cards })} />
      <Seg label="View" value={settings.view} options={[{ id: "seat", label: "Seat (tilted)" }, { id: "classic", label: "Classic (flat)" }]} onPick={(view) => onChange({ view })} />
      <Seg label="Motion" value={settings.motion} options={[{ id: "off", label: "Off" }, { id: "fast", label: "Fast" }, { id: "normal", label: "Normal" }, { id: "cinematic", label: "Cinematic" }]} onPick={(motion) => onChange({ motion })} />
      <Seg label="Sound" value={settings.sound ? "on" : "off"} options={[{ id: "off", label: "Off" }, { id: "on", label: "On" }]} onPick={(v) => onChange(v === "on" ? { sound: true, muted: false } : { sound: false })} />
      {canVibrate ? <Seg label="Vibrate on my turn" value={settings.vibrate ? "on" : "off"} options={[{ id: "off", label: "Off" }, { id: "on", label: "On" }]} onPick={(v) => onChange({ vibrate: v === "on" })} /> : null}
      {canKeepAwake && !practice ? <Seg label="Keep the screen on while I am seated" value={settings.keepAwake ? "on" : "off"} options={[{ id: "off", label: "Off" }, { id: "on", label: "On" }]} onPick={(v) => onChange({ keepAwake: v === "on" })} /> : null}
      <Seg label="Show amounts in big blinds" value={settings.units} options={[{ id: "tel", label: "Off" }, { id: "bb", label: "On" }]} onPick={(units) => onChange({ units })} />
      <Seg label="Explain my options" value={settings.explainOptions ? "on" : "off"} options={[{ id: "off", label: "Off" }, { id: "on", label: "On" }]} onPick={(v) => onChange({ explainOptions: v === "on" })} />
      <span className="t-small c-3">At your turn, a line says what the buttons do; on an upright phone, a ? button opens it. Sideways phones show neither. Hide tips turns this off; turn it back on here.</span>
      {practice ? null : (
        <>
          <Seg label="My cards after a hand" value={settings.afterHand} options={[{ id: "ask", label: "Ask me" }, { id: "muck", label: "Always muck" }, { id: "show", label: "Always show" }]} onPick={(afterHand) => onChange({ afterHand })} />
          <span className="t-small c-3">All-in hands and the best hand at a showdown are always shown. &quot;Always show&quot; leaves out hands you folded. Mucked cards stay face down here, but every hand is public on the chain once it has settled.</span>
        </>
      )}
      {!practice && (autoTopUpOffered || settings.autoTopUp) ? (
        <>
          <Seg label="Auto top up" value={settings.autoTopUp ? "on" : "off"} options={[{ id: "off", label: "Off" }, { id: "on", label: "On" }]} onPick={(v) => onChange({ autoTopUp: v === "on" })} />
          <span className="t-small c-3">When you run out of chips, this table page buys in again from your lobby balance into your held seat without asking, while it is open. If the lobby balance is short, it asks instead.</span>
        </>
      ) : null}
      {wallets.length > 1 ? (
        <div className="tp-field">
          <label htmlFor="wallet-picker">Wallet</label>
          <select id="wallet-picker" className="tp-input" value={activeRdns ?? ""} onChange={(e) => onChooseWallet(e.target.value)} data-testid="wallet-picker">
            {wallets.map((w) => (
              <option key={w.info.rdns} value={w.info.rdns}>
                {w.info.name}
              </option>
            ))}
          </select>
          <span className="t-small c-3">Changing the wallet signs you out here, so the table never mixes two accounts.</span>
        </div>
      ) : null}
    </section>
  );
}
