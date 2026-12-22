import { Icon } from "@bettercad/ui";
import type { AiCard } from "./tools";

/**
 * Cards in the Ask AI chat that show the circuit's own words rather than the AI's (Kev, 2026-12-22): every part and
 * what it is for, the request ticked off against the parts that deliver it, and what a second reader made of it.
 */
export function AiCardView({ card }: { card: AiCard }) {
  if (card.kind === "parts") {
    const groups = new Map<string, typeof card.rows>();
    for (const r of card.rows) groups.set(r.block ?? "", [...(groups.get(r.block ?? "") ?? []), r]);
    const unsaid = card.rows.filter((r) => !r.why).length;
    return (
      <div className="bc-ai-plan bc-ai-card">
        <details>
          <summary className="bc-ai-plan-head">
            What each part is for, {card.rows.length} {card.rows.length === 1 ? "part" : "parts"}
            {unsaid ? `, ${unsaid} with no reason given` : ""}
          </summary>
          {[...groups].map(([block, rows]) => (
            <div key={block} className="bc-ai-card-group">
              {block && <p className="bc-ai-card-block">{block}</p>}
              <ul aria-label={block ? `Parts in ${block}` : "Parts"}>
                {rows.map((r) => (
                  <li key={r.ref}>
                    <strong>{r.ref}</strong> <span className="bc-ai-card-what">{r.what}</span>: {r.why ?? <em>no reason given</em>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
        {card.flags.length > 0 && (
          <ul className="bc-ai-card-flags" aria-label="Design checks">
            {card.flags.map((f) => (
              <li key={f}>
                <Icon name="warning" size={14} />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if (card.kind === "needs") {
    const met = card.rows.filter((r) => r.state === "met").length;
    return (
      <div className="bc-ai-plan bc-ai-card">
        <p className="bc-ai-plan-head">
          Your request, {met} of {card.rows.length} delivered
        </p>
        <ol aria-label="Your request">
          {card.rows.map((r) => (
            <li key={r.text} className={r.state === "met" ? "bc-ai-plan-done" : "bc-ai-card-open"}>
              <Icon name={r.state === "met" ? "check" : "warning"} size={14} />
              <span>
                {r.text}
                <span className="bc-ai-card-what">
                  {r.state === "met" ? `: ${r.by}` : r.state === "missing" ? ": nothing delivers this yet" : ": a part for this is gone or joined to nothing"}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    );
  }
  return (
    <div className="bc-ai-plan bc-ai-card">
      <p className="bc-ai-plan-head">Second opinion, from a reader who saw only the circuit</p>
      <p>{card.does}</p>
      {card.missing.length + card.concerns.length === 0 ? (
        <p className="bc-ai-card-what">Nothing missing or wrong.</p>
      ) : (
        <ul className="bc-ai-card-flags" aria-label="Second opinion">
          {[...card.missing.map((m) => `Missing: ${m}`), ...card.concerns].map((m) => (
            <li key={m}>
              <Icon name="warning" size={14} />
              <span>{m}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
