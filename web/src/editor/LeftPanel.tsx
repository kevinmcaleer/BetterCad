import { useState, type ReactNode } from "react";
import { Banner, Button, ContextMenu, Icon, PartsTree, type ContextMenuState, type MenuEntry, type RowToggle, type TreeItem } from "@bettercad/ui";
import { KIND_LABEL, PRIMITIVES, type BuiltLink, type Feature, type ModelDoc, type Part, type PartKind } from "../state/document";
import { featureIcon, partIcon } from "./Timeline";
import {
  BrowserPanel,
  type BrowserConstruct,
  type BrowserJoint,
  type BrowserModel,
  type BrowserPanelProps,
  type BrowserSketch,
  type OriginItem,
} from "./Browser";
import type { WorldPlaneName } from "../viewport/engine";

export type PanelId = "parts" | "library" | "robot" | "history" | "print";

export const PANEL_TITLES: Record<PanelId, string> = {
  parts: "Browser",
  library: "Library",
  robot: "Catalogue",
  history: "History",
  print: "Print",
};

export interface LeftPanelProps {
  panel: PanelId;
  doc: ModelDoc;
  /** The parts built up to the timeline marker. */
  parts: Part[];
  selection: string[];
  onSelect: (ids: string[]) => void;
  onAdd: (kind: PartKind) => void;
  onToggle: (id: string, what: Exclude<RowToggle, "active">) => void;
  onRename: (id: string, name: string) => void;
  /** The model's name, renamed from the top of the browser. */
  onRenameModel: (name: string) => void;
  /** A view-only share. */
  readOnly?: boolean;
  onReorder: (id: string, beforeId: string | null) => void;
  partMenu: (ids: string[]) => MenuEntry[];
  renameId: string | null;
  onRenameIdChange: (id: string | null) => void;
  /** The browser's sketches, origin planes and their eyes. */
  sketches: BrowserSketch[];
  /** Components (#171) as built, empty ones too, and the one you're working in. */
  links?: BuiltLink[];
  activeComponent?: string | null;
  onActivate?: (id: string | null) => void;
  onMoveInto?: (ids: string[], to: string | null) => void;
  /** Joints (#172) as built. */
  joints?: BrowserJoint[];
  /** Named poses (#177) and what to do with them, under Joints in the browser. */
  poses?: Pick<BrowserModel, "poses" | "atPose"> &
    Required<Pick<BrowserPanelProps, "onPose" | "onSavePose" | "onUpdatePose" | "onRenamePose" | "onDeletePose">>;
  /** Named views (#40) in the browser: the saved ones, the standard view the camera is in, and what the rows do. */
  views?: { list: BrowserModel["views"]; at: string | null; homeSet: boolean; rendering?: boolean; act: NonNullable<BrowserPanelProps["onView"]> };
  /** Section analyses, under Analysis in the browser, and what to do with them. */
  sections?: Pick<BrowserModel, "sections" | "section"> &
    Required<Pick<BrowserPanelProps, "onApplySection" | "onEditSection" | "onRenameSection" | "onDeleteSection">>;
  origin: OriginItem[];
  onOrigin: (shown: OriginItem[]) => void;
  onBodiesHidden: (ids: string[], hidden: boolean, name?: string) => void;
  onSketchesHidden: (ids: string[], hidden: boolean, name?: string) => void;
  isolateMenu?: BrowserPanelProps["isolateMenu"];
  onBodiesGhost?: BrowserPanelProps["onBodiesGhost"];
  referenceMenu?: BrowserPanelProps["referenceMenu"];
  componentMenu?: BrowserPanelProps["componentMenu"];
  onExportBodies?: BrowserPanelProps["onExportBodies"];
  onBrowserPicked: (id: string | null) => void;
  onRowPick?: (id: string) => boolean;
  onSketchOn: (plane: WorldPlaneName) => void;
  /** Construction geometry (#265) for the browser, and sketching on a construction plane. */
  construct?: BrowserConstruct[];
  /** Decals (#263), shown under their bodies. */
  decals?: BrowserModel["decals"];
  /** Canvases (#248) and what to do with them. */
  canvases?: { list: BrowserModel["canvases"]; on: NonNullable<BrowserPanelProps["onCanvas"]> };
  /** Drawings (#555): the list, the one whose sheet is open, and the browser's actions on them. */
  drawings?: { list: BrowserModel["drawings"]; open: string | null; on: NonNullable<BrowserPanelProps["onDrawing"]>; leave?: () => void };
  /** The electronics design (#606) and opening its views. */
  electronics?: { summary: BrowserModel["electronics"]; on: NonNullable<BrowserPanelProps["onElectronics"]> };
  onSketchOnStep?: (id: string) => void;
  features: Feature[];
  at: number;
  failed: Map<string, string>;
  summary: (f: Feature) => string;
  activeFeatureId: string | null;
  onSelectFeature: (f: Feature) => void;
  onRenameFeature: (id: string, name: string) => void;
  onReorderFeature: (id: string, beforeId: string | null) => void;
  featureMenu: (id: string) => MenuEntry[];
  featureRenameId: string | null;
  onFeatureRenameIdChange: (id: string | null) => void;
  /** Back to the browser, from any other panel. */
  onBack: () => void;
  /** The Print panel (#100), made by the editor. */
  printPanel: ReactNode;
  /** Robot parts (#187), made by the editor. */
  robotPanel: ReactNode;
}

/**
 * The panel floating on the left. The browser is the home panel; the Library, Print and History
 * open in its place, from the top bar and the account menu, with a way back. Settings is a dialog (SettingsDialog).
 */
export function LeftPanel(p: LeftPanelProps) {
  if (p.panel === "parts") return <PartsPanel {...p} />;
  return (
    <>
      <div className="bc-panel-back">
        <Button size="dense" icon="chevron" className="bc-back-btn" label="Browser" title="Back to the browser" shortcut="Esc" onClick={p.onBack} />
        <span className="bc-panel-back-title">{PANEL_TITLES[p.panel]}</span>
      </div>
      <PanelBody {...p} />
    </>
  );
}

function PanelBody(p: LeftPanelProps) {
  switch (p.panel) {
    case "parts":
      return <PartsPanel {...p} />;
    case "library":
      return <LibraryPanel {...p} />;
    case "history":
      return <HistoryPanel {...p} />;
    case "print":
      return <>{p.printPanel}</>;
    case "robot":
      return <>{p.robotPanel}</>;
  }
}

function PartsPanel(p: LeftPanelProps) {
  return (
    <BrowserPanel
      model={{
        name: p.doc.name,
        parts: p.parts,
        sketches: p.sketches,
        origin: p.origin,
        readOnly: p.readOnly,
        links: p.links,
        active: p.activeComponent,
        joints: p.joints,
        construct: p.construct,
        decals: p.decals,
        canvases: p.canvases?.list,
        drawings: p.drawings?.list,
        drawing: p.drawings?.open,
        electronics: p.electronics?.summary,
        views: p.views?.list,
        atView: p.views?.at,
        homeSet: p.views?.homeSet,
        rendering: p.views?.rendering,
        poses: p.poses?.poses,
        atPose: p.poses?.atPose,
        sections: p.sections?.sections,
        section: p.sections?.section,
      }}
      selection={p.selection}
      onSelect={p.onSelect}
      onAdd={p.onAdd}
      onToggle={p.onToggle}
      onActivate={p.onActivate}
      onMoveInto={p.onMoveInto}
      onBodiesHidden={p.onBodiesHidden}
      onSketchesHidden={p.onSketchesHidden}
      isolateMenu={p.isolateMenu}
      onBodiesGhost={p.onBodiesGhost}
      referenceMenu={p.referenceMenu}
      componentMenu={p.componentMenu}
      onExportBodies={p.onExportBodies}
      onOrigin={p.onOrigin}
      onPicked={p.onBrowserPicked}
      onRowPick={p.onRowPick}
      onSelectSketch={(id) => {
        const f = p.features.find((x) => x.id === id);
        if (f) p.onSelectFeature(f);
      }}
      onRename={p.onRename}
      onRenameModel={p.onRenameModel}
      onRenameSketch={p.onRenameFeature}
      onReorder={p.onReorder}
      onSketchOn={p.onSketchOn}
      onSketchOnStep={p.onSketchOnStep}
      partMenu={p.partMenu}
      sketchMenu={p.featureMenu}
      renameId={p.renameId}
      onRenameIdChange={p.onRenameIdChange}
      onView={p.views?.act}
      onPose={p.poses?.onPose}
      onSavePose={p.poses?.onSavePose}
      onUpdatePose={p.poses?.onUpdatePose}
      onRenamePose={p.poses?.onRenamePose}
      onDeletePose={p.poses?.onDeletePose}
      onApplySection={p.sections?.onApplySection}
      onEditSection={p.sections?.onEditSection}
      onRenameSection={p.sections?.onRenameSection}
      onDeleteSection={p.sections?.onDeleteSection}
      onCanvas={p.canvases?.on}
      onDrawing={p.drawings?.on}
      onLeaveDrawing={p.drawings?.leave}
      onElectronics={p.electronics?.on}
    />
  );
}

function LibraryPanel(p: LeftPanelProps) {
  const shapes = PRIMITIVES.map((kind) => ({ kind, label: KIND_LABEL[kind], icon: partIcon(kind) }));
  return (
    <>
      <p className="bc-note">Click a shape to add it. Make one a hole in its properties, then Group it with a solid to cut it out.</p>
      <div className="bc-tiles bc-tiles-labelled">
        {shapes.map((s) => (
          <button key={s.kind} type="button" className="bc-tile" data-tip={`Add a ${s.label.toLowerCase()}`} onClick={() => p.onAdd(s.kind)}>
            <Icon name={s.icon} size={28} />
            <span>{s.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/** The timeline as rows, for people who prefer a list: the same steps, actions and selection as the bar. */
function HistoryPanel(p: LeftPanelProps) {
  const [menu, setMenu] = useState<{ id: string; at: ContextMenuState } | null>(null);
  const items: TreeItem[] = p.features.map((f, i) => ({
    id: f.id,
    name: f.name,
    icon: featureIcon(f),
    // Steps after the marker, and suppressed ones, are not built: shown muted.
    hidden: i >= p.at || !!f.suppressed,
    warning: p.failed.get(f.id),
  }));
  const rolledBack = p.at < p.features.length;
  return (
    <>
      <div className="bc-parts-head">
        <h2 className="bc-panel-title">History</h2>
        <span className="bc-note bc-count">{p.features.length ? (rolledBack ? `${p.at} of ${p.features.length}` : `${p.features.length}`) : ""}</span>
      </div>
      <p className="bc-note">Every step that builds the model, in order. Drag to reorder, F2 to rename, right-click to suppress or delete.</p>
      {rolledBack && <Banner tone="info">Rolled back. The model shows the first {p.at} steps, and new steps go in at the marker.</Banner>}
      <PartsTree
        label="History"
        items={items}
        selection={p.activeFeatureId ? [p.activeFeatureId] : []}
        onSelect={(ids) => {
          const f = p.features.find((x) => x.id === ids[ids.length - 1]);
          if (f) p.onSelectFeature(f);
        }}
        onRename={p.onRenameFeature}
        onReorder={p.onReorderFeature}
        toggles={[]}
        renameId={p.featureRenameId}
        onRenameIdChange={p.onFeatureRenameIdChange}
        onContextMenu={(id, at) => setMenu({ id, at })}
        empty={<p className="bc-note">No steps yet. Add a shape and it shows here and on the timeline.</p>}
      />
      <ContextMenu
        at={menu?.at ?? null}
        onClose={() => setMenu(null)}
        label="Step actions"
        title={p.features.find((f) => f.id === menu?.id)?.name}
        entries={menu ? p.featureMenu(menu.id) : []}
      />
    </>
  );
}
