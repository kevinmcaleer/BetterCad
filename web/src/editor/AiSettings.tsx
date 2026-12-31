/** Ask AI in Settings: the same setup as the Ask AI card, with a note once it's saved. Loaded with Settings' Ask AI part. */
import { useState } from "react";
import { AiSetup, useSavedKeys, type AccountKeys } from "../ai/AiSetup";
import { guestAnswer, keepGuestAnswer } from "../ai/guest";
import { readSettings } from "../ai/settings";

export default function AiSettings({ account }: { account: AccountKeys | null }) {
  const [settings, setSettings] = useState(readSettings);
  const [round, setRound] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [saved, onSaved] = useSavedKeys(account, () => setSettings(readSettings()));
  const [jigsaw, setJigsaw] = useState(() => guestAnswer("Jigsaw") === "yes");
  return (
    <>
      <AiSetup
        key={round}
        inline
        settings={settings}
        account={account}
        saved={saved}
        onSaved={onSaved}
        onDone={(s) => {
          setSettings(s);
          setRound((n) => n + 1);
          setNote(s.key ? "Saved." : "Key removed.");
        }}
      />
      {settings.key && (
        <label className="bc-check">
          <input
            type="checkbox"
            checked={jigsaw}
            onChange={(e) => {
              keepGuestAnswer("Jigsaw", e.target.checked ? "yes" : "no");
              setJigsaw(e.target.checked);
            }}
          />
          Jigsaw can use this key
        </label>
      )}
      {note && (
        <p className="bc-note" role="status">
          {note}
        </p>
      )}
    </>
  );
}
