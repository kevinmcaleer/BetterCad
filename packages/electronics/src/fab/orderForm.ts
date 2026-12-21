import type { Board } from "../model";
import { stackOf, viaOpen } from "../pcb/stack";

/**
 * A board house's order form, filled in (#938): each field of the form by its own label, with the value to pick for
 * this board, so nobody works a number out by eye. The form's fields and choices are data in `houses.json`, read from
 * the house's page on the date given; where the board asks for something the form does not offer, the line says so
 * and gives the nearest the form has.
 */
export interface OrderFormSpec {
  /** The page the form is on, and the day it was read. */
  url: string;
  checked: string;
  layers: number[];
  /** Board thicknesses offered, mm. */
  thickness: number[];
  /** Track and gap choices, in thousandths of an inch: 6 is "6/6 mil". */
  trackGap: number[];
  /** Smallest-hole choices, mm. */
  holes: number[];
  /** The form's own word for each solder mask and silkscreen colour. */
  mask: Record<string, string>;
  silk: Record<string, string>;
  /** Fields this app holds nothing for, with what to pick. */
  fixed: { label: string; value: string }[];
}

export interface FormLine {
  label: string;
  value: string;
  /** Said beside a value the form cannot give exactly. */
  note?: string;
}

export interface FormFacts {
  width: number;
  height: number;
  thickness: number;
  layers: number;
  minTrack: number | null;
  minGap: number;
  minHole: number | null;
}

const MIL = 0.0254;
const trim = (n: number) => String(Math.round(n * 1000) / 1000);
const nearest = (all: number[], want: number) => all.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
/** The largest choice that is no bigger than what the board needs: the house must be able to make that or finer. */
const fineEnough = (all: number[], need: number) => [...all].sort((a, b) => b - a).find((v) => v <= need + 1e-6);

export function orderForm(spec: OrderFormSpec, board: Board, facts: FormFacts, panel: boolean): FormLine[] {
  const out: FormLine[] = [];
  out.push({ label: "Board type", value: panel ? "Panel by Customer" : "Single pieces" });
  out.push({ label: "Size", value: `${trim(facts.width)} × ${trim(facts.height)} mm` });
  out.push({ label: "Quantity", value: "Your choice" });

  out.push(
    spec.layers.includes(facts.layers)
      ? { label: "Layers", value: `${facts.layers} Layers` }
      : { label: "Layers", value: `${nearest(spec.layers, facts.layers)} Layers`, note: `The board has ${facts.layers}; the form does not offer that.` },
  );

  const thick = nearest(spec.thickness, facts.thickness);
  out.push({
    label: "Thickness",
    value: `${trim(thick)} mm`,
    ...(Math.abs(thick - facts.thickness) > 1e-6 ? { note: `The board is ${trim(facts.thickness)} mm; this is the nearest the form offers.` } : {}),
  });

  const finest = Math.min(facts.minTrack ?? Infinity, facts.minGap) / MIL;
  const step = fineEnough(spec.trackGap, finest);
  const least = Math.min(...spec.trackGap);
  out.push(
    step !== undefined
      ? { label: "Min track/spacing", value: `${step}/${step} mil` }
      : {
          label: "Min track/spacing",
          value: `${least}/${least} mil`,
          note: `The board's finest track or gap is ${trim(finest * MIL)} mm, finer than the form's ${least} mil (${trim(least * MIL)} mm). Widen it, or ask the board house.`,
        },
  );

  if (facts.minHole === null) out.push({ label: "Min hole size", value: "No Drill" });
  else {
    const hole = fineEnough(spec.holes, facts.minHole);
    const small = Math.min(...spec.holes);
    out.push(
      hole !== undefined
        ? { label: "Min hole size", value: `${trim(hole)} mm` }
        : {
            label: "Min hole size",
            value: `${trim(small)} mm`,
            note: `The board's smallest hole is ${trim(facts.minHole)} mm, smaller than the form's ${trim(small)} mm. Make it bigger, or ask the board house.`,
          },
    );
  }

  const mask = board.mask ?? "green";
  out.push({ label: "Solder mask", value: spec.mask[mask] ?? mask });
  const silk = board.silk ?? "white";
  out.push({ label: "Silkscreen", value: spec.silk[silk] ?? silk });

  const open = board.vias.filter((v) => viaOpen(board, v)).length;
  out.push(
    open === 0
      ? { label: "Via process", value: "Tenting vias" }
      : open === board.vias.length
        ? { label: "Via process", value: "Vias not covered" }
        : {
            label: "Via process",
            value: "Tenting vias",
            note: `${open} of ${board.vias.length} vias are left open in the files. Say so under Other special request.`,
          },
  );

  const outer = stackOf(board).plies.find((p) => p.kind === "copper")?.thickness ?? 0.035;
  out.push({ label: "Finished copper", value: `${Math.max(1, Math.round(outer / 0.035))} oz Cu` });
  out.push(...spec.fixed);
  return out;
}

/** The sheet as plain text, to keep with the files. */
export function orderFormText(house: string, spec: OrderFormSpec, lines: FormLine[]): string {
  const wide = Math.max(...lines.map((l) => l.label.length));
  return (
    [
      `${house} order form`,
      spec.url,
      "",
      ...lines.flatMap((l) => [`${l.label.padEnd(wide)}  ${l.value}`, ...(l.note ? [`${" ".repeat(wide)}  Check: ${l.note}`] : [])]),
      "",
      `Fields as the form had them on ${spec.checked}. Leave the rest as the form sets them.`,
    ].join("\r\n") + "\r\n"
  );
}
