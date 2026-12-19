/**
 * Settings (Kev, 2026-12-19): a dialog over the view, opened from the account menu, rather than a panel in the
 * browser's place. Everything here applies at once, so it has only Done. Loaded when it first opens.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import { Button, Dialog, Fields, Icon, NumberField } from "@bettercad/ui";
import { ORIENT_WEIGHTS, type OrientWeights } from "../state/document";
import type { ThemeSetting } from "../state/theme";
import { formatCombo } from "../state/commands";
import { ThemePicker } from "./ThemePicker";
import { cachedBytes, clearCachedApp } from "../pwa/register";
import { loupeAuto, setLoupeAuto } from "../state/loupePref";
import { setToolbarMode, toolbarMode, type ToolbarMode } from "./ribbonPrefs";
import type { AccountKeys } from "../ai/AiSetup";

const AiSettings = lazy(() => import("./AiSettings"));

export interface SettingsDialogProps {
  onClose: () => void;
  theme: ThemeSetting;
  onTheme: (t: ThemeSetting) => void;
  timelineShown: boolean;
  onTimelineShown: (on: boolean) => void;
  /** The printer's build volume in the view (#100), shared with the Print panel. */
  bedShown: boolean;
  onBedShown: (on: boolean) => void;
  /** How orientation suggestions are scored (#103). */
  orientWeights: OrientWeights;
  onOrientWeights: (w: OrientWeights) => void;
  /** Signed in: the account's saved Ask AI keys. */
  account: AccountKeys | null;
  /** Accounts are on here, so signing in would let the key be kept with the account. */
  canSignIn: boolean;
}

export function SettingsDialog({ onClose, ...p }: SettingsDialogProps) {
  return (
    <Dialog
      open
      modal
      title="Settings"
      icon="settings"
      onCancel={onClose}
      className="bc-settings-dialog"
      footer={<Button variant="primary" label="Done" onClick={onClose} />}
    >
      <SettingsBody {...p} />
    </Dialog>
  );
}

/** Ask AI's own setup: the AI, its model and your key, kept with your kevsrobots account when you're signed in. */
function AiSetting({ account, canSignIn }: { account: AccountKeys | null; canSignIn: boolean }) {
  return (
    <>
      <h2 className="bc-panel-title">Ask AI</h2>
      <Suspense fallback={<p className="bc-note">Loading…</p>}>
        <AiSettings account={account} />
      </Suspense>
      {!account && canSignIn && <p className="bc-note">Sign in to keep the key with your kevsrobots account, so Ask AI works wherever you sign in.</p>}
    </>
  );
}

function SettingsBody(p: Omit<SettingsDialogProps, "onClose">) {
  return (
    <>
      <h2 className="bc-panel-title">Theme</h2>
      <ThemePicker value={p.theme} onChange={p.onTheme} />
      <p className="bc-note">System follows your device, light or dark. Holoroom is a black drawing room with a yellow grid.</p>
      <ToolbarSetting />
      <AiSetting account={p.account} canSignIn={p.canSignIn} />
      <h2 className="bc-panel-title">Timeline</h2>
      <label className="bc-check">
        <input type="checkbox" checked={p.timelineShown} onChange={(e) => p.onTimelineShown(e.target.checked)} />
        <span>Show the timeline under the view</span>
      </label>
      <h2 className="bc-panel-title">Build volume</h2>
      <label className="bc-check">
        <input type="checkbox" checked={p.bedShown} onChange={(e) => p.onBedShown(e.target.checked)} />
        <span>Show the build volume</span>
      </label>
      <p className="bc-note">The space your printer can print in. Choose your printer in Print.</p>
      <LoupeSetting />
      <OfflineSettings />
      <h2 className="bc-panel-title">Units</h2>
      <p className="bc-note">Millimetres. Z points up.</p>
      <h2 className="bc-panel-title">Keyboard shortcuts</h2>
      <p className="bc-note">Press ? or open Help to see them, or {formatCombo("mod+k")} to find any command.</p>
      <h2 className="bc-panel-title">Advanced</h2>
      <h3 className="bc-sub" id="bc-orient-weights">
        Orientation suggestions
      </h3>
      <div role="group" aria-labelledby="bc-orient-weights">
        <Fields>
          {(
            [
              ["contact", "Contact"],
              ["overhang", "Overhang"],
              ["height", "Height"],
            ] as const
          ).map(([k, label]) => (
            <NumberField
              key={k}
              label={label}
              value={p.orientWeights[k]}
              min={0}
              max={1}
              step={0.1}
              precision={2}
              unit="none"
              onCommit={(v) => p.onOrientWeights({ ...p.orientWeights, [k]: Math.max(0, Math.min(1, v)) })}
            />
          ))}
        </Fields>
      </div>
      <p className="bc-note">How much each counts when the Print panel suggests a way to lay the model: more on the bed, less overhang, less height.</p>
      <Button size="dense" label="Reset" title="Back to 0.4, 0.4 and 0.2" onClick={() => p.onOrientWeights(ORIENT_WEIGHTS)} />
      {import.meta.env.DEV || import.meta.env.VITE_GALLERY ? (
        <>
          <h2 className="bc-panel-title">Components</h2>
          <a className="bc-wide-btn bc-outline bc-link-btn" href="#/gallery">
            <Icon name="template" />
            <span>Open the component gallery</span>
          </a>
        </>
      ) : null}
    </>
  );
}

/** The tool bar: the desktop ribbon, the compact bar, or whichever suits the window. */
function ToolbarSetting() {
  const [mode, setMode] = useState(toolbarMode);
  const choices: [ToolbarMode, string][] = [
    ["auto", "Automatic"],
    ["ribbon", "Ribbon"],
    ["compact", "Compact"],
  ];
  return (
    <>
      <h2 className="bc-panel-title" id="bc-toolbar-mode">
        Tool bar
      </h2>
      <div role="radiogroup" aria-labelledby="bc-toolbar-mode">
        {choices.map(([m, label]) => (
          <label key={m} className="bc-check">
            <input
              type="radio"
              name="bc-toolbar-mode"
              checked={mode === m}
              onChange={() => {
                setToolbarMode(m);
                setMode(m);
              }}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <p className="bc-note">
        Automatic shows the ribbon, with big tools and a list under each group, on wide screens with a mouse, and the compact bar on tablets and phones.
      </p>
    </>
  );
}

/** The magnifier loupe (#387): some people would rather it never opened by itself. */
function LoupeSetting() {
  const [on, setOn] = useState(loupeAuto);
  return (
    <>
      <h2 className="bc-panel-title">Loupe</h2>
      <label className="bc-check">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setLoupeAuto(e.target.checked);
            setOn(e.target.checked);
          }}
        />
        <span>Open the loupe where points crowd</span>
      </label>
      <p className="bc-note">It magnifies points that sit close together in sketches and joints. Hold Alt to open it any time.</p>
    </>
  );
}

/** The cached app (#94): how much it takes, and a way to clear it. */
function OfflineSettings() {
  const [bytes, setBytes] = useState<number | null>(null);
  const [cleared, setCleared] = useState(false);
  useEffect(() => {
    let gone = false;
    void cachedBytes().then((b) => !gone && setBytes(b));
    return () => {
      gone = true;
    };
  }, []);
  if (typeof caches === "undefined") return null;
  return (
    <>
      <h2 className="bc-panel-title">Offline</h2>
      <p className="bc-note">
        BetterCad keeps itself in this browser so it opens offline
        {bytes !== null ? `, using ${bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`}` : ""}.
        {cleared ? " Cleared: the next load fetches it again." : ""}
      </p>
      <Button
        label="Clear cached app"
        title="Remove the cached app; your autosaves stay"
        disabled={cleared}
        onClick={() =>
          void clearCachedApp().then(() => {
            setCleared(true);
            setBytes(null);
          })
        }
      />
    </>
  );
}
