import { useEffect, useMemo, useState } from "react";
import type { Material } from "three";
import { Button, FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import { readPalette } from "../viewport/colours";
import { setZebra, zebraMaterial, type ZebraAxis } from "./zebraMaterial";

const AXES: { id: ZebraAxis; label: string; title: string }[] = [
  { id: "x", label: "X", title: "Stripes run round X, left to right" },
  { id: "y", label: "Y", title: "Stripes run round Y, front to back" },
  { id: "z", label: "Z", title: "Stripes run round Z, straight up" },
];

export interface ZebraToolProps {
  /** Hands the striped material to the view; null takes it off. */
  onSkin: (skin: Material | null) => void;
  onClose: () => void;
}

/**
 * Zebra stripes (#901): draws every body on show with reflected stripes, to see how smoothly its faces meet. It changes
 * nothing and rebuilds nothing: the stripes are a shader. Loaded the first time it is opened.
 */
export function ZebraTool({ onSkin, onClose }: ZebraToolProps) {
  const [axis, setAxis] = useState<ZebraAxis>("z");
  const [width, setWidth] = useState(10);
  const [fixed, setFixed] = useState(false);
  // The theme's colours, read again when the theme changes under the open tool.
  const [theme, setTheme] = useState(0);
  useEffect(() => {
    const seen = new MutationObserver(() => setTheme((n) => n + 1));
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => seen.disconnect();
  }, []);
  // A new material for each look, so the view sees a change and draws again; three keeps the compiled shader.
  const material = useMemo(() => {
    const m = zebraMaterial();
    const p = readPalette();
    setZebra(m, { axis, width, fixed }, { light: p.viewport, dark: p.ink });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `theme` only says the colours changed
  }, [axis, width, fixed, theme]);
  useEffect(() => {
    onSkin(material);
    return () => {
      onSkin(null);
      material.dispose();
    };
  }, [material, onSkin]);
  return (
    <FeaturePanel title="Zebra stripes" icon="zebra" cancel={{ label: "Close", title: "Put the stripes away", onClick: onClose }}>
      <FeatureRow label="Round">
        <span role="group" aria-label="Round" className="bc-segmented">
          {AXES.map((a) => (
            <Button key={a.id} label={a.label} title={a.title} on={axis === a.id} onClick={() => setAxis(a.id)} />
          ))}
        </span>
      </FeatureRow>
      <NumberField id="bc-zebra-width" label="Stripe width" unit="°" value={width} min={1} max={45} onCommit={(v) => setWidth(v)} />
      <FeatureRow label="Pattern">
        <span role="group" aria-label="Pattern" className="bc-segmented">
          <Button label="Reflected" title="The stripes are reflections, and slide as you turn the view" on={!fixed} onClick={() => setFixed(false)} />
          <Button label="Fixed" title="The stripes stay where they are on the model" on={fixed} onClick={() => setFixed(true)} />
        </span>
      </FeatureRow>
      <PanelNote>
        <span role="status">
          {fixed ? "The stripes are fixed to the model." : "Turn the view and watch the stripes slide."} Where they break, two faces only touch. Where they
          kink, the faces are tangent. Where they flow on, the curve carries across.
        </span>
      </PanelNote>
    </FeaturePanel>
  );
}
