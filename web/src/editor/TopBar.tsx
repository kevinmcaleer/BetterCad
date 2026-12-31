import { Fragment, useState, type ReactNode } from "react";
import { Button, Icon, IconButton, MenuButton, Separator, ToolButton, Toolbar, cx, type MenuEntry } from "@bettercad/ui";
import type { ThemeSetting } from "../state/theme";
import { formatCombo } from "../state/commands";
import { ThemePicker } from "./ThemePicker";
import type { CloudState } from "../files/useFiles";
import { go } from "../cloud/route";
import { TOOL_GROUPS, type ToolId } from "./tools";
import { CONSTRUCT_KINDS, type ConstructKind } from "../state/document";
import { constructIcon } from "./Timeline";
import type { PanelId } from "./LeftPanel";
import type { RibbonTab } from "./ribbonPrefs";
import { AppSwitcher } from "./AppSwitcher";

const CLOUD_TEXT: Record<CloudState, string> = {
  saved: "Saved to your account",
  saving: "Saving to your account…",
  dirty: "Changes not saved to your account yet",
  offline: "Offline: saves when you're back",
  unreachable: "Server not answering: saves when it's back",
  signin: "Sign-in ran out: click Save to log in again",
  error: "Not saved to your account",
};

export interface TopBarProps {
  /** Work going on in the background (renders for the film strip): a progress wheel, gone when there is none. */
  background?: ReactNode;
  /** The armed tool, and arming one. Read-only shares have no tools. */
  tool: ToolId;
  onArmTool: (t: ToolId) => void;
  /** The open left panel, and opening one (null folds it away). */
  panel: PanelId | null;
  onPanel: (p: PanelId | null) => void;
  /** Opens the Settings dialog (from the account menu). */
  onSettings: () => void;
  /** The Parameters dialog, open over the view, and opening or closing it. */
  paramsOpen?: boolean;
  onParams?: () => void;
  /** Ask AI (Kev, 2026-12-07): describe a part and the AI builds it. */
  aiOpen?: boolean;
  onAskAi?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string;
  redoLabel: string;
  onUndo: () => void;
  onRedo: () => void;
  /** The File menu's entries after Save: Save as, New, Open and Import. */
  saveEntries: MenuEntry[];
  /** The recent files, at the foot of the File menu. */
  recentEntries?: MenuEntry[];
  /** Save's tooltip in the File menu when the model is not saved to an account: where it saves to. */
  saveTip?: string;
  onSave?: () => void;
  /** New model: a button beside File, so starting over is easy to find. */
  onNewModel?: () => void;
  onPalette: () => void;
  theme: ThemeSetting;
  onTheme: (t: ThemeSetting) => void;
  /** Under 900px: the button that opens the props sheet. */
  onProps: () => void;
  propsOpen: boolean;
  /** Signed in (#88): who. Null when signed out. */
  account?: { name: string; admin?: boolean } | null;
  /** False when there is no server to sign in to. */
  accountsOn?: boolean;
  /** The model is saved to the account (#90): how that stands. */
  cloud?: CloudState | null;
  /** Versions in the Save menu opens the version history (#91). */
  onHistory?: () => void;
  /** Set when the model can be shared (#92). */
  onShare?: () => void;
  onSignOut?: () => void;
  /** Install BetterCad as an app (#95), when the browser offers it. */
  onInstall?: () => void;
  /** A share link is open: read-only, with downloads and a way to make it yours. An admin's look has no copy. */
  shared?: { owner: string; admin?: boolean } | null;
  onOpenCopy?: () => void;
  onDownloadBcad?: () => void;
  /** Opens the Insert model picker (#484). */
  onInsertModel?: () => void;
  onExport?: () => void;
  /** Build steps: a picture per timeline step and a Markdown guide, as a .zip. */
  onExportSteps?: () => void;
  /** Send to kevsrobots: the build steps to one of your kevsrobots projects. */
  onSendSteps?: () => void;
  /** The kevsrobots project the model was sent to before, so the entry offers an update. */
  sentTo?: string;
  /** Help (#110): shortcuts, the tour, the course, reports and About. */
  helpEntries?: MenuEntry[];
  /** The Construct menu (#265): arms the tool for a kind of plane, axis or point. */
  onConstruct?: (k: ConstructKind) => void;
  /** Mirror (#69): its own button before Pattern, though both arm the Pattern tool. */
  mirrorOn?: boolean;
  onMirror?: () => void;
  /** New component (#171): an empty one to work in, inside the active one. From bodies is on their menu. */
  onNewComponent?: () => void;
  /** Opens or folds the My models panel (#480): a folder button beside the browser's, on both bars. */
  onModels?: () => void;
  modelsOpen?: boolean;
  /**
   * The desktop ribbon: when set, the bar grows a row of tabs and big tools, and this draws the open tab's tools
   * (loaded after first paint). Unset, the compact bar shows.
   */
  ribbon?: (tab: Exclude<RibbonTab, "sketch">) => ReactNode;
  /** A sketch is open: the ribbon's Sketch tab takes over, and this draws its tools. */
  sketchRibbon?: ReactNode;
  /** A drawing's sheet is open (#559): the ribbon's Drawing tab takes over the same way. */
  drawingRibbon?: ReactNode;
  /** The Render view is open: the ribbon's Render tab holds its options. */
  renderRibbon?: ReactNode;
  /** The Render tab, chosen while the Render view is closed: opens it. */
  onRender?: () => void;
  /** Another tab chosen while the Render view is open: it goes back to modelling. */
  onLeaveRender?: () => void;
  /** Another tab chosen while a drawing's sheet is open: it closes (it keeps every change as you go) and the tab opens. */
  onLeaveDrawing?: () => void;
  /** Leaves the schematic or the board for the 3D view, keeping what the workspace was showing. */
  onLeaveElectronics?: () => void;
  /** Jigsaw's front door (#1085): its own name, and Electronics as the only tab. */
  jigsaw?: boolean | undefined;
  /** Jigsaw's four stages and Order the board, in place of the tabs. Unset on a phone, where the stages float over the view. */
  stages?: ReactNode;
  /** Open in BetterCad: back to every workspace, with the same model. */
  onLeaveJigsaw?: (() => void) | undefined;
  /** Opens the electronics view used last, or the schematic (#731): choosing the Electronics tab does this. */
  onElectronics?: () => void;
  /** The schematic or the board is open (#617): the Electronics tab shows that view's tools. */
  electronicsRibbon?: ReactNode;
  /** The compact bar's last button: the ribbon's tabs and tools as a sheet, for phones and tablets. */
  onMoreTools?: () => void;
  /**
   * A phone-wide window: Parameters, Ask AI and Help fold into the account menu, so the bar fits on one row with nothing
   * cut off at either end.
   */
  phone?: boolean;
}

const TABS: [Exclude<RibbonTab, "sketch">, string][] = [
  ["model", "Model"],
  ["assemble", "Assemble"],
  ["inspect", "Inspect"],
  ["drawing", "Drawing"],
  ["render", "Render"],
  ["electronics", "Electronics"],
  ["surface", "Surface"],
];

/** The Construct menu's entries: planes, then axes, then points, as in Fusion. */
export function constructEntries(on: (k: ConstructKind) => void): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const k of CONSTRUCT_KINDS) {
    const prev = out.length ? CONSTRUCT_KINDS[CONSTRUCT_KINDS.indexOf(k) - 1] : undefined;
    if (prev && prev.what !== k.what) out.push({ kind: "separator", id: `s-${k.what}` });
    out.push({ id: k.id, label: k.label, icon: constructIcon(k.what), onSelect: () => on(k.id) });
  }
  return out;
}

/**
 * The File menu's entries: Save, then the editor's file entries (Save as, New, Open, Import), then Share, Versions
 * and Export, then the recent files.
 */
export function fileMenuEntries(
  p: Pick<
    TopBarProps,
    "saveEntries" | "recentEntries" | "onSave" | "saveTip" | "onShare" | "onHistory" | "onExport" | "onExportSteps" | "onSendSteps" | "sentTo" | "cloud"
  >,
): MenuEntry[] {
  return [
    { id: "save", label: p.saveTip ?? "Save", icon: "save", keys: formatCombo("mod+s"), onSelect: () => p.onSave?.() },
    ...p.saveEntries,
    { kind: "separator", id: "s-share" },
    // Share and Versions need the model in an account; they stay in the menu, greyed, so you know where they are.
    { id: "share", label: "Share…", icon: "share", disabled: !p.onShare, onSelect: () => p.onShare?.() },
    { id: "versions", label: "Versions…", icon: "history", disabled: !(p.cloud && p.onHistory), onSelect: () => p.onHistory?.() },
    { id: "export", label: "Export…", icon: "download", keys: formatCombo("mod+e"), onSelect: () => p.onExport?.() },
    { id: "steps", label: "Build steps (.zip)…", icon: "image", disabled: !p.onExportSteps, onSelect: () => p.onExportSteps?.() },
    {
      id: "send",
      label: p.sentTo ? "Update on kevsrobots…" : "Send to kevsrobots…",
      icon: "upload",
      disabled: !p.onSendSteps,
      onSelect: () => p.onSendSteps?.(),
    },
    ...(p.recentEntries ?? []),
  ];
}

/**
 * The File menu: Save, New, Open, Share, Versions, Export and the recent files. Ctrl+S still saves straight away.
 * When the model is saved to an account, the icon and description say how that stands.
 */
function FileMenu(p: TopBarProps) {
  const bad = p.cloud === "error" || p.cloud === "offline" || p.cloud === "unreachable" || p.cloud === "signin";
  return (
    <>
      <MenuButton
        label="File"
        align="end"
        entries={fileMenuEntries(p)}
        trigger={(t) => (
          <Button
            {...t}
            variant="primary"
            className={cx("bc-file-btn", bad && "bc-bad")}
            icon={
              p.cloud === "offline" || p.cloud === "unreachable"
                ? "cloudOff"
                : p.cloud === "error" || p.cloud === "signin"
                  ? "warning"
                  : p.cloud
                    ? "cloud"
                    : "save"
            }
            label="File"
            title="Save, new, open, share and export"
            aria-describedby={p.cloud ? "bc-cloud-state" : undefined}
          >
            <Icon name="chevronDown" size={14} />
          </Button>
        )}
      />
      {p.cloud && (
        <span id="bc-cloud-state" className="bc-sr-only">
          {CLOUD_TEXT[p.cloud]}
        </span>
      )}
    </>
  );
}

/** The panels a top-bar button opens: pressing it again goes back to the browser. */
const panelToggle = (p: TopBarProps, id: PanelId) => () => p.onPanel(p.panel === id ? "parts" : id);

/** Jigsaw's way to the rest of BetterCad: the same model, to fit the board in a chassis. */
const leaveJigsaw = (p: TopBarProps) =>
  p.jigsaw && p.onLeaveJigsaw ? (
    <Button size="dense" icon="cube" label="Open in BetterCad" title="Open this model in BetterCad, to fit the board in a chassis" onClick={p.onLeaveJigsaw} />
  ) : null;

export function TopBar(p: TopBarProps) {
  const [tab, setTab] = useState<Exclude<RibbonTab, "sketch">>("model");
  const [folded, setFolded] = useState(false);
  const ribbon = !p.shared && p.ribbon;
  // A sketch, a drawing or the Render view takes the ribbon over with its own tab; the model's tabs wait.
  const over = p.sketchRibbon
    ? { id: "sketch", label: "Sketch", tools: p.sketchRibbon }
    : p.drawingRibbon
      ? { id: "drawing", label: "Drawing", tools: p.drawingRibbon }
      : p.renderRibbon
        ? { id: "render", label: "Render", tools: p.renderRibbon }
        : p.electronicsRibbon
          ? { id: "electronics", label: "Electronics", tools: p.electronicsRibbon }
          : null;
  const sketching = !!over;
  const inPlace = TABS.some(([id]) => id === over?.id);
  const overTab = over && (
    <button type="button" role="tab" id={`bc-tab-${over.id}`} className="bc-tab" aria-selected aria-controls="bc-ribbon-tools">
      {over.label}
    </button>
  );
  const title = (
    <span className="bc-title">
      <Icon name="cube" size={18} />
      <span className="bc-brand">{p.jigsaw ? "Jigsaw" : "BetterCad"}</span>
      <AppSwitcher />
    </span>
  );
  if (ribbon) {
    const pick = (t: Exclude<RibbonTab, "sketch">) => {
      // Render is a view more than a tab of tools: choosing it opens the Render view, which brings its own tools.
      if (t === "render") {
        if (over?.id === "drawing") p.onLeaveDrawing?.();
        if (over?.id === "electronics") p.onLeaveElectronics?.();
        return p.onRender?.();
      }
      if (over?.id === "render") p.onLeaveRender?.();
      if (over?.id === "drawing") p.onLeaveDrawing?.();
      // The Electronics tab is a way into the schematic and the board: it opens one straight away (#731).
      if (t === "electronics" && p.onElectronics) {
        if (over?.id !== "electronics") p.onElectronics();
        return;
      }
      if (over?.id === "electronics") p.onLeaveElectronics?.();
      setTab(t);
      setFolded(false);
    };
    return (
      <header className={cx("bc-top bc-top-ribbon", (folded || (p.jigsaw && !over)) && "bc-folded")}>
        <div className="bc-ribbon-bar">
          {title}
          {browserToggle(p)}
          {modelsToggle(p)}
          {p.jigsaw && p.stages}
          {!(p.jigsaw && p.stages) && (
            <span className="bc-ribbon-tabs" role="tablist" aria-label="Tool tabs">
              {/* Sketch goes first; an open drawing's own tab stands in for the model's Drawing tab. */}
              {sketching && !inPlace && overTab}
              {TABS.filter(([id]) => (p.jigsaw ? id === "electronics" : id !== "render" || p.onRender || over?.id === id)).map(([id, label]) =>
                id === over?.id ? (
                  <Fragment key={id}>{overTab}</Fragment>
                ) : (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    id={`bc-tab-${id}`}
                    className="bc-tab"
                    aria-selected={!sketching && tab === id}
                    aria-controls="bc-ribbon-tools"
                    // A sketch keeps you in it until you finish; the Render view, a drawing and the electronics views let you
                    // go straight to another tab.
                    disabled={over?.id === "sketch"}
                    data-tip={folded ? undefined : "Double-click to fold the tools away"}
                    onClick={() => pick(id)}
                    onDoubleClick={() => setFolded(!folded)}
                  >
                    {label}
                  </button>
                ),
              )}
            </span>
          )}
          {leaveJigsaw(p)}
          <span className="bc-grow" />
          {undoRedo(p)}
          <Separator />
          {rightSide(p)}
        </div>
        {!folded && (over || !p.jigsaw) && (
          <div className="bc-ribbon-tools" id="bc-ribbon-tools" role="tabpanel" aria-labelledby={`bc-tab-${over ? over.id : tab}`}>
            <Toolbar label={over ? `${over.label} tools` : "Model tools"} className="bc-ribbon-groups">
              {over ? over.tools : ribbon(tab)}
            </Toolbar>
          </div>
        )}
      </header>
    );
  }
  return (
    <header className="bc-top">
      {title}
      {browserToggle(p)}
      {modelsToggle(p)}
      {p.jigsaw && p.stages}
      {leaveJigsaw(p)}
      <Separator />
      {undoRedo(p)}
      {!p.shared && !p.jigsaw && (
        <>
          <Separator />
          <Toolbar label="Model tools" className="bc-top-tools">
            {TOOL_GROUPS.map((g, i) => (
              <span key={g.id} className="bc-tool-group" role="group" aria-label={g.label}>
                {i > 0 && <Toolbar.Separator />}
                {g.id === "make" && (
                  <>
                    <ToolButton icon="component" label="New component" onPress={p.onNewComponent} />
                    <ToolButton icon="shapes" label="Library" pressed={p.panel === "library"} onPress={panelToggle(p, "library")} />
                    <ToolButton icon="screw" label="Catalogue" pressed={p.panel === "robot"} onPress={panelToggle(p, "robot")} />
                    {p.onInsertModel && <ToolButton icon="insertModel" label="Insert model" shortcut={formatCombo("shift+i")} onPress={p.onInsertModel} />}
                  </>
                )}
                {g.tools.map((t) =>
                  t.id === "pattern" ? (
                    <Fragment key={t.id}>
                      <ToolButton icon="flipH" label="Mirror" pressed={!!p.mirrorOn} onPress={p.onMirror} />
                      <ToolButton icon={t.icon} label={t.label} pressed={p.tool === t.id && !p.mirrorOn} onPress={() => p.onArmTool(t.id)} />
                    </Fragment>
                  ) : t.id === "construct" ? (
                    <MenuButton
                      key={t.id}
                      label="Construct"
                      entries={constructEntries((k) => p.onConstruct?.(k))}
                      trigger={({ onClick, ...rest }) => <ToolButton {...rest} icon={t.icon} label={t.label} pressed={p.tool === t.id} onPress={onClick} />}
                    />
                  ) : (
                    <ToolButton
                      key={t.id}
                      icon={t.icon}
                      label={t.label}
                      shortcut={t.key && formatCombo(t.key)}
                      pressed={p.tool === t.id}
                      onPress={() => p.onArmTool(t.id)}
                    />
                  ),
                )}
              </span>
            ))}
            {p.onMoreTools && <ToolButton className="bc-more-btn" icon="more" colour={false} label="More tools" onPress={p.onMoreTools} />}
          </Toolbar>
        </>
      )}
      <span className="bc-grow" />
      {rightSide(p)}
    </header>
  );
}

function undoRedo(p: TopBarProps) {
  return (
    <>
      <Button
        icon="undo"
        title={p.canUndo ? `Undo ${p.undoLabel.toLowerCase()}` : "Undo"}
        shortcut={formatCombo("mod+z")}
        disabled={!p.canUndo}
        onClick={p.onUndo}
      />
      <Button
        icon="redo"
        title={p.canRedo ? `Redo ${p.redoLabel.toLowerCase()}` : "Redo"}
        shortcut={formatCombo("shift+mod+z")}
        disabled={!p.canRedo}
        onClick={p.onRedo}
      />
    </>
  );
}

/** Find, properties, Parameters, Save (or a share's downloads), Help and the account menu, on the bar's right. */
function rightSide(p: TopBarProps) {
  return (
    <>
      {p.background}
      <IconButton className="bc-find" icon="search" title={`Find a command (/ or ${formatCombo("mod+k")})`} onClick={p.onPalette} />
      <IconButton className="bc-props-toggle" icon="info" title={p.propsOpen ? "Hide properties" : "Show properties"} on={p.propsOpen} onClick={p.onProps} />
      {!p.shared && !p.phone && <IconButton icon="sliders" title="Parameters" on={!!p.paramsOpen} onClick={p.onParams} />}
      {p.shared ? (
        <>
          <span className="bc-owner">by {p.shared.owner}</span>
          <MenuButton
            label="Download"
            align="end"
            entries={[
              { id: "print", label: "STL, 3MF, STEP or glTF…", icon: "download", onSelect: () => p.onExport?.() },
              { id: "bcad", label: "BetterCad model (.bcad)", icon: "save", onSelect: () => p.onDownloadBcad?.() },
            ]}
            trigger={(t) => <Button {...t} icon="download" label="Download" title="Download this model" />}
          />
          {!p.shared.admin && <Button variant="primary" icon="copy" label="Open a copy" title="Open a copy in BetterCad to change it" onClick={p.onOpenCopy} />}
        </>
      ) : (
        <>
          {p.onNewModel && !p.phone && (
            <Button
              icon="plus"
              label={p.ribbon ? "New" : undefined}
              aria-label="New model"
              title="New model: start over with an empty one"
              shortcut={formatCombo("mod+n")}
              onClick={p.onNewModel}
            />
          )}
          <FileMenu {...p} />
        </>
      )}
      {p.onAskAi && !p.shared && !p.phone && (
        <Button
          icon="sparkle"
          label={p.ribbon ? "Ask AI" : undefined}
          aria-label="Ask AI"
          title="Ask AI: describe a part and it's built for you"
          shortcut={formatCombo("mod+i")}
          on={!!p.aiOpen}
          onClick={p.onAskAi}
        />
      )}
      {p.helpEntries && !p.phone && (
        <MenuButton label="Help" align="end" entries={p.helpEntries} trigger={(t) => <Button {...t} icon="help" title="Help" data-help-button="" />} />
      )}
      <MenuButton
        label="Account and settings"
        align="end"
        entries={[
          ...(p.account
            ? [
                { kind: "title" as const, id: "who", label: p.account.name },
                { id: "library", label: "My models", icon: "folder" as const, onSelect: () => go("#/library") },
                { id: "account", label: "Account", icon: "user" as const, onSelect: () => go("#/account") },
                ...(p.account.admin ? [{ id: "admin", label: "Admin", icon: "lock" as const, onSelect: () => go("#/admin") }] : []),
                { id: "signout", label: "Sign out", icon: "close" as const, onSelect: () => p.onSignOut?.() },
              ]
            : p.accountsOn
              ? [{ id: "signin", label: "Sign in", icon: "user" as const, onSelect: () => go("#/signin?next=%23%2F") }]
              : [{ id: "signin", label: "Accounts can't be reached here", icon: "cloudOff" as const, disabled: true, onSelect: () => {} }]),
          { kind: "separator", id: "s1" },
          ...(p.phone && !p.shared ? [{ id: "params", label: "Parameters", icon: "sliders" as const, onSelect: () => p.onParams?.() }] : []),
          ...(p.phone && !p.shared && p.onAskAi ? [{ id: "ai", label: "Ask AI", icon: "sparkle" as const, onSelect: () => p.onAskAi?.() }] : []),
          ...(p.shared ? [] : [{ id: "print", label: "Print settings", icon: "printer" as const, onSelect: () => p.onPanel("print") }]),
          { id: "settings", label: "Settings", icon: "settings" as const, onSelect: p.onSettings },
          ...(p.onInstall ? [{ id: "install", label: "Install BetterCad", icon: "download" as const, onSelect: p.onInstall }] : []),
          ...(p.phone && p.helpEntries ? [{ kind: "title" as const, id: "help", label: "Help" }, ...p.helpEntries] : []),
          { kind: "title", id: "t", label: "Theme" },
        ]}
        trigger={(t) =>
          p.account ? (
            <Button {...t} data-help-button={p.phone ? "" : undefined} className="bc-avatar-btn" title={`${p.account.name}: account and settings`}>
              <span className="bc-avatar" aria-hidden>
                {p.account.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
            </Button>
          ) : p.accountsOn ? (
            <Button {...t} data-help-button={p.phone ? "" : undefined} icon="user" label="Sign in" title="Account and settings" />
          ) : (
            <Button {...t} data-help-button={p.phone ? "" : undefined} icon="user" title="Account and settings" />
          )
        }
      >
        <div className="bc-menu-extra">
          <ThemePicker value={p.theme} onChange={p.onTheme} compact />
        </div>
      </MenuButton>
    </>
  );
}

function modelsToggle(p: TopBarProps) {
  if (!p.onModels) return null;
  return (
    <IconButton
      className="bc-models-toggle"
      icon="folder"
      title={p.modelsOpen ? "Hide my models" : "My models"}
      on={!!p.modelsOpen}
      aria-controls={p.modelsOpen ? "bc-models-side" : undefined}
      onClick={p.onModels}
    />
  );
}

function browserToggle(p: TopBarProps) {
  return (
    <IconButton
      className="bc-browser-toggle"
      icon="layers"
      title="Browser"
      on={p.panel === "parts"}
      aria-controls="bc-left-panel"
      onClick={() => p.onPanel(p.panel === "parts" ? null : "parts")}
    />
  );
}
