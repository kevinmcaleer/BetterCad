/** Ask AI in Settings: the same setup as the Ask AI card, with a note once it's saved. Loaded with Settings' Ask AI part. */
import { useState } from "react";
import { AiSetup, useSavedKeys, type AccountKeys } from "../ai/AiSetup";
import { readSettings } from "../ai/settings";

export default function AiSettings({ account }: { account: AccountKeys | null }) {
  const [settings, setSettings] = useState(readSettings);
  const [round, setRound] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [saved, onSaved] = useSavedKeys(account, () => setSettings(readSettings()));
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
      {note && (
        <p className="bc-note" role="status">
          {note}
        </p>
      )}
    </>
  );
}
