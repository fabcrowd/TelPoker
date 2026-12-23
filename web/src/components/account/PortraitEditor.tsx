"use client";

import { formatPortrait, parsePortrait, PORTRAIT_PARTS, type MyProfile, type PortraitChoice, type PortraitPart } from "@telcoinpoker/shared";
import { useState, type ReactNode } from "react";
import settings from "../AccountSettings.module.css";
import { automaticPortrait, Portrait, PORTRAIT_OPTIONS } from "../table/Portrait";
import styles from "./PortraitEditor.module.css";

const LEGENDS: Record<PortraitPart, string> = { disc: "Background", coat: "Jacket", skin: "Skin", hair: "Hair", hairColour: "Hair color", detail: "Extra" };

export interface PortraitEditorProps {
  profile: MyProfile;
  busy: boolean;
  onPatch: (body: { portrait: string | null }, done: string) => Promise<boolean>;
  /** The result of the last portrait save or reset. */
  notice?: ReactNode;
  /** The choice changed, so a "saved" beside the buttons no longer describes what is shown. */
  onEdit: () => void;
}

/** The account setting for the drawn portrait: a preview, one group of choices per part, and Save. */
export function PortraitEditor({ profile, busy, onPatch, notice, onEdit }: PortraitEditorProps) {
  // Null follows what is stored, so the row shows the new state when the page is refreshed.
  const [draft, setDraft] = useState<PortraitChoice | null>(null);
  const stored = profile.portrait ? parsePortrait(profile.portrait) : null;
  const current = stored ?? automaticPortrait(profile.username);
  const choice = draft ?? current;
  const code = formatPortrait(choice);

  async function onReset() {
    if (await onPatch({ portrait: null }, "Automatic portrait restored.")) setDraft(null);
  }

  return (
    <div className={`${settings.row} ${styles.row}`} data-testid="portrait-editor">
      <div>
        <p className={settings.name}>Portrait</p>
        <p className={settings.help}>Shown at the table, in the lobby, on leaderboards and on your profile.</p>
      </div>
      <div className={styles.editor}>
        <div className={styles.preview} data-testid="portrait-preview">
          <Portrait name={profile.username} code={code} />
        </div>
        {PORTRAIT_PARTS.map((part) => {
          const isColor = part !== "hair" && part !== "detail";
          return (
            <fieldset key={part} className={styles.part}>
              <legend className={styles.legend}>{LEGENDS[part]}</legend>
              <div className={isColor ? styles.swatches : styles.words}>
                {PORTRAIT_OPTIONS[part].map((option, n) => (
                  <label key={option.value} className={styles.option} title={isColor ? option.name : undefined}>
                    <input
                      type="radio"
                      name={`portrait-${part}`}
                      value={n}
                      checked={choice[part] === n}
                      onChange={() => {
                        setDraft({ ...choice, [part]: n });
                        onEdit();
                      }}
                      aria-label={option.name}
                      data-testid={`portrait-${part}-${n}`}
                    />
                    <span className={styles.face} style={isColor ? { background: option.value } : undefined} aria-hidden="true">
                      {isColor ? null : option.name}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
        <div className={styles.actions}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || code === formatPortrait(current)}
            onClick={() => onPatch({ portrait: code }, "Portrait saved.")}
            data-testid="portrait-save"
          >
            Save portrait
          </button>
          {profile.portrait ? (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={onReset} data-testid="portrait-reset">
              Use the automatic portrait
            </button>
          ) : null}
          <div className={styles.notice} aria-live="polite">
            {notice}
          </div>
        </div>
      </div>
    </div>
  );
}
