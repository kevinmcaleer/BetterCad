import { drawBodiesWith, drawsBodies } from "@bettercad/electronics/pcb/solid";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Banner,
  Button,
  ContextMenu,
  ESC,
  cx,
  TooltipLayer,
  useEscape,
  type ContextMenuState,
  type MenuEntry,
  type RailItem,
  type RowToggle,
} from "@bettercad/ui";
import { createStore } from "../state/store";
import { componentBodies } from "./boardBits";
import { earlierWarning, laterText, moveText, recoveredText, type MoveNote } from "./DeleteStepDialog";
import {
  addCombine,
  addPart,
  build,
  groupOf,
  groupParams,
  cutTool,
  cutPocket,
  addMatingGear,
  addRack,
  fitBelt,
  meshGears,
  ratioText,
  type GearFeature,
  partFrame,
  staleFits,
  updateFits,
  fixMate,
  printed,
  gapFitOf,
  type FitId,
  applyProfile,
  profileFromSettings,
  PRIMITIVES,
  makeComponent,
  stampComponent,
  moveInto,
  changeParts,
  duplicateParts,
  featureParts,
  featureSummary,
  newDoc,
  newId,
  removeFeature,
  removeParts,
  fixSketchLinks,
  sketchBrokenLinks,
  reorderFeature,
  addParam,
  paramScope,
  relinkSketches,
  removeParam,
  setExpr,
  updateParam,
  dependents,
  moveProblem,
  moveWarning,
  lostText,
  removeWithDependents,
  reorderPart,
  setLook,
  withTrackMates,
  updateFeature,
  KIND_LABEL,
  overhangs,
  type CheckArea,
  ORIENT_WEIGHTS,
  apply as applyTurn,
  turnPlacement,
  type Orientation,
  type OrientWeights,
  centreMove,
  holeOffsetOf,
  updateHole,
  type HoleFeature,
  estimateWeight,
  fitCheck,
  fitMessage,
  materialOf,
  outside,
  placePart,
  printerOf,
  unionBox,
  DEFAULT_INFILL,
  type Box3,
  type PrintSettings,
  type CombineParams,
  type Feature,
  type FinishFeature,
  type SurfaceFeature,
  type ModelDoc,
  type Part,
  type PartKind,
  type PatternKind,
  type Vec3,
  homePose,
  namedPoseValues,
  nextPoseName,
  removePose,
  savePose,
  patternCopyIds,
  addDrive,
  updateDrive,
  driveTo,
  resolvePose,
  type DriveFeature,
  type DriveParams,
  linkTransforms,
  poseNesting,
  rigidMates,
  moveGeo,
  type Mat4,
  posedFrames,
  setPose,
  jointValue,
  movable,
  combine as combineMass,
  mat4Apply,
  type MassProps,
  type Pose,
  CONSTRUCT_KINDS,
  constructKind as kindInfo,
  type ConstructKind,
} from "../state/document";
import { addBoard } from "@bettercad/kernel/board";
import type { ThemeSetting } from "../state/theme";
import { useTheme } from "../state/useTheme";
import { createRegistry, formatCombo, type Command, type CommandContext } from "../state/commands";
import { TOOLS, type ToolId } from "./tools";
import { fadedOutside } from "./fade";
import { AppShell } from "./AppShell";
import { TopBar } from "./TopBar";
import { useRibbon } from "./ribbonPrefs";
import { LeftPanel, PANEL_TITLES, type PanelId } from "./LeftPanel";
import { useViewport } from "./useViewport";
import { View3D, type ViewDecal } from "../viewport/View3D";
import { useStatus } from "./useStatus";
import { useKernel } from "../kernel/useKernel";
import { useImportProgress } from "../files/useImportProgress";
import { ImportToast } from "../files/ImportToast";
import { PREVIEW_ID, usePreview, type PreviewRequest } from "../kernel/usePreview";
import { useFiles } from "../files/useFiles";
import { useDrop } from "../files/useDrop";
import { Timeline, partIcon } from "./Timeline";
import { useSketch } from "../sketch/useSketch";
import { loadSolver } from "../sketch/solver";
import type { Sketch, Solver } from "@bettercad/sketch";
import { useExtrude } from "../extrude/useExtrude";
import { bedLabel, newProfileId, usePrinterProfiles } from "../print/profiles";
import { NO_FIT, type FitChoice } from "../fit/FitMenu";
import type { CombineOp } from "./CombineBar";
import { useFinish } from "../finish/useFinish";
import type { SurfaceShow } from "../surface/SurfaceTool";
import { usePushPull } from "../finish/usePushPull";
import { useHole } from "../hole/useHole";
import { useCoil } from "../coil/useCoil";
import { usePlacePart } from "../catalogue/usePlacePart";
import { useMount } from "../mount/useMount";
import type { JointSession } from "../joint/useJoint";
import type { JointUi } from "../joint/JointPanel";
import { originShapes, useConstruct } from "../construct/useConstruct";
import { usePattern } from "../pattern/usePattern";
import { install, useInstallable, useLaunchFiles } from "../pwa/install";
import type { FileHandle } from "../files/fileStore";
import { useMeasure } from "../measure/useMeasure";
import { useAccount } from "../cloud/account";
import { go } from "../cloud/route";
import { logInAgain } from "../cloud/trouble";
import { useTour } from "../tour/Tour";
import { COURSE_URL, ELECTRONICS_GUIDE_URL } from "../help/about";
import { actionLog, editSummary } from "../report/actionLog";
import { lastError, onCaught, watchWindow, type Caught } from "../report/errors";
import { APP_VERSION } from "../version";
import { useWhatsNew } from "../whatsnew/useWhatsNew";
import { useTips } from "../tips/useTips";
import { STAGE, useStageNotice } from "../stage/useStageNotice";
import { useWelcome, welcomeOff } from "../welcome/useWelcome";
import { saveBcad } from "@bettercad/kernel/bcad";
import { canImport, type BodyMass, type Clash, type ExportFormat, type Mate } from "@bettercad/kernel";
import { Matrix4, type Material } from "three";
import type { RenderSession, RenderStyle, SaveSize } from "../render/session";
import type { RenderBody } from "../render/pathRender";
import type { StripController, StripDeps } from "../render/strip";
import type { DrawingApi, DrawingTool, NoteTool, SelectedSize, SheetChoice, ViewCall } from "../drawing/DrawingView";
import type { DrawingSheet } from "@bettercad/kernel/drawing";
import { eui } from "../electronics/ui";
import { showPieces, showView, startGuide, type EEdit } from "../electronics/actions";
import { DEFAULT_CAMERA, type CameraState } from "../viewport/camera";
import type { PrintCheck, Suggestion } from "../print/PrintPanel";
import { Page } from "../pages/Page";
import { AXES, ROW, axisOf, planeOf, type OriginItem } from "./Browser";
import type { BodyDrag, WorldPlaneName } from "../viewport/engine";
import type { IkDragHooks } from "../joint/ikDrag";
import type { IkProblem } from "../state/ik";

/** The gear bar loads when the Gear tool is first armed, keeping it out of the first paint. */
const PatternBar = lazy(() => import("../pattern/PatternBar").then((m) => ({ default: m.PatternBar })));
// The armed tool's options strip: only Section, Move and Turn draw one, so it loads when first needed.
const StageBars = lazy(() => import("./Stage").then((m) => ({ default: m.StageBars })));
const DeleteStepDialog = lazy(() => import("./DeleteStep").then((m) => ({ default: m.DeleteStepDialog })));
const DeleteStepsDialog = lazy(() => import("./DeleteStep").then((m) => ({ default: m.DeleteStepsDialog })));
const EmptyState = lazy(() => import("./EmptyState").then((m) => ({ default: m.EmptyState })));
const MountBar = lazy(() => import("../mount/MountBar").then((m) => ({ default: m.MountBar })));
// The Extrude bar loads after first paint (the shell's budget), and is fetched as soon as the editor is up, so it is
// there before the first E and the distance field can take focus.
const loadExtrudeBar = () => import("../extrude/ExtrudeUI");
/** The sketch toolbars and size labels: fetched just after first paint, so sketching never waits on them. */
const loadSketchUI = () => import("../sketch/SketchUI");
const SketchBars = lazy(() => loadSketchUI().then((m) => ({ default: m.SketchBars })));
const SketchLabels = lazy(() => loadSketchUI().then((m) => ({ default: m.SketchLabels })));
const SketchPickBar = lazy(() => loadSketchUI().then((m) => ({ default: m.SketchPickBar })));
const SketchRibbon = lazy(() => loadSketchUI().then((m) => ({ default: m.SketchRibbon })));
// The desktop ribbon's tools load after first paint; the top bar draws its tabs meanwhile.
const RibbonTools = lazy(() => import("./Ribbon").then((m) => ({ default: m.RibbonTools })));
// More tools: the ribbon as a sheet on the compact bar, loaded when it opens.
const MoreTools = lazy(() => import("./MoreTools").then((m) => ({ default: m.MoreTools })));
const ExtrudeBar = lazy(() => loadExtrudeBar().then((m) => ({ default: m.ExtrudeBar })));
/** Tools that work on the model as posed (see poseOn). */
const POSED_TOOLS = new Set(["select", "sketch", "extrude", "revolve"]);
const MeasureBar = lazy(() => import("../measure/MeasureBar").then((m) => ({ default: m.MeasureBar })));
// The command palette loads the first time it opens, to keep it out of first paint.
const CommandPalette = lazy(() => import("./CommandPalette").then((m) => ({ default: m.CommandPalette })));
const CombineBar = lazy(() => import("./CombineBar").then((m) => ({ default: m.CombineBar })));
const PlaceBar = lazy(() => import("../catalogue/PlaceBar").then((m) => ({ default: m.PlaceBar })));
// The sketch palette only shows while a sketch is open, so it loads then.
const SketchPanel = lazy(() => import("../sketch/SketchPanel").then((m) => ({ default: m.SketchPanel })));
// Folded into the top bar's i button until opened, so it loads after first paint.
const Properties = lazy(() => import("./Properties").then((m) => ({ default: m.Properties })));
const HoleBar = lazy(() => import("../hole/HoleBar").then((m) => ({ default: m.HoleBar })));
const CoilBar = lazy(() => import("../coil/CoilBar").then((m) => ({ default: m.CoilBar })));
const FinishBar = lazy(() => import("../finish/FinishBar").then((m) => ({ default: m.FinishBar })));
const PushPullBar = lazy(() => import("../finish/PushPullBar").then((m) => ({ default: m.PushPullBar })));
const Versions = lazy(() => import("../cloud/Versions").then((m) => ({ default: m.Versions })));
const ShareDialog = lazy(() => import("../cloud/ShareDialog").then((m) => ({ default: m.ShareDialog })));
const ModelPicker = lazy(() => import("../insert/ModelPicker").then((m) => ({ default: m.ModelPicker })));
const InsertModelDialog = lazy(() => import("../insert/InsertModelDialog").then((m) => ({ default: m.InsertModelDialog })));
const MakeExternalDialog = lazy(() => import("../insert/MakeExternalDialog").then((m) => ({ default: m.MakeExternalDialog })));
const SendDialog = lazy(() => import("../steps/SendDialog").then((m) => ({ default: m.SendDialog })));
const AboutDialog = lazy(() => import("../help/AboutDialog").then((m) => ({ default: m.AboutDialog })));
// Release notes (What's new) load in their own chunk, after first paint.
const WhatsNewDialog = lazy(() => import("../whatsnew/WhatsNew").then((m) => ({ default: m.WhatsNewDialog })));
const WhatsNewCard = lazy(() => import("../whatsnew/WhatsNew").then((m) => ({ default: m.WhatsNewCard })));
// The tips card (Help → Tips) loads only when it shows.
const TipsCard = lazy(() => import("../tips/Tips").then((m) => ({ default: m.TipsCard })));
// "BetterCad is in alpha": once, on your first visit.
// The welcome card: starting points, community projects and What's new, in its own chunk.
const JigsawStages = lazy(() => import("../electronics/JigsawStages").then((m) => ({ default: m.JigsawStages })));
const WelcomeHost = lazy(() => import("../welcome/WelcomeHost").then((m) => ({ default: m.WelcomeHost })));
const StageNotice = lazy(() => import("../stage/StageNotice").then((m) => ({ default: m.StageNotice })));
const ReportDialog = lazy(() => import("../report/ReportDialog").then((m) => ({ default: m.ReportDialog })));
const AskAi = lazy(() => import("../ai/AskAi"));
const SettingsDialog = lazy(() => import("./SettingsDialog").then((m) => ({ default: m.SettingsDialog })));
const ParamsDialog = lazy(() => import("./ParamsPanel").then((m) => ({ default: m.ParamsDialog })));
const CataloguePanel = lazy(() => import("../catalogue/CataloguePanel").then((m) => ({ default: m.CataloguePanel })));
const ConstructBar = lazy(() => import("../construct/ConstructBar").then((m) => ({ default: m.ConstructBar })));
const JointTool = lazy(() => import("../joint/JointPanel").then((m) => ({ default: m.JointTool })));
const LoftTool = lazy(() => import("../loft/LoftTool").then((m) => ({ default: m.LoftTool })));
const SweepTool = lazy(() => import("../sweep/SweepTool").then((m) => ({ default: m.SweepTool })));
const SurfaceTool = lazy(() => import("../surface/SurfaceTool").then((m) => ({ default: m.SurfaceTool })));
const SplitTool = lazy(() => import("../split/SplitTool").then((m) => ({ default: m.SplitTool })));
/** A mesh body Recognise features can read (#437): as it was imported, or with only repairs on it (#864, #865). */
const asImported = (p: Part) =>
  !!p.imported?.mesh &&
  !p.copy &&
  !p.ops?.some(
    (o) =>
      o.op !== "closeHoles" &&
      o.op !== "removeLoose" &&
      o.op !== "joinPieces" &&
      o.op !== "reduce" &&
      o.op !== "smooth" &&
      o.op !== "weld" &&
      o.op !== "remesh" &&
      o.op !== "scale",
  );
const TessellateTool = lazy(() => import("../mesh/TessellateTool").then((m) => ({ default: m.TessellateTool })));
const ScaleTool = lazy(() => import("../mesh/ScaleTool").then((m) => ({ default: m.ScaleTool })));
const RemeshTool = lazy(() => import("../mesh/RemeshTool").then((m) => ({ default: m.RemeshTool })));
const WeldTool = lazy(() => import("../mesh/WeldTool").then((m) => ({ default: m.WeldTool })));
const SmoothTool = lazy(() => import("../mesh/SmoothTool").then((m) => ({ default: m.SmoothTool })));
const SeparateTool = lazy(() => import("../mesh/SeparateTool").then((m) => ({ default: m.SeparateTool })));
const ReduceTool = lazy(() => import("../mesh/ReduceTool").then((m) => ({ default: m.ReduceTool })));
const CheckTool = lazy(() => import("../check/CheckTool").then((m) => ({ default: m.CheckTool })));
const DraftTool = lazy(() => import("../draft/DraftTool").then((m) => ({ default: m.DraftTool })));
const CurvatureTool = lazy(() => import("../curvature/CurvatureTool").then((m) => ({ default: m.CurvatureTool })));
const ContinuityTool = lazy(() => import("../continuity/ContinuityTool").then((m) => ({ default: m.ContinuityTool })));
const ZebraTool = lazy(() => import("../zebra/ZebraTool").then((m) => ({ default: m.ZebraTool })));
const RecogniseTool = lazy(() => import("../recognise/RecogniseTool").then((m) => ({ default: m.RecogniseTool })));
const GearTool = lazy(() => import("../gear/GearBar").then((m) => ({ default: m.GearTool })));
const gearKey = (id: string) => `gear:${id}`;
/** Decals' pictures as data: URLs, made once per picture. */
const decalUrls = new Map<string, string>();
const decalUrl = (type: string, blob: string, data: string) => {
  const key = `${type}:${blob}`;
  let url = decalUrls.get(key);
  if (!url) decalUrls.set(key, (url = `data:${type};base64,${data}`));
  return url;
};
const CanvasTool = lazy(() => import("../canvas/CanvasBar").then((m) => ({ default: m.CanvasTool })));
const DecalTool = lazy(() => import("../decal/DecalBar").then((m) => ({ default: m.DecalTool })));
const DriveDialog = lazy(() => import("../joint/DriveDialog").then((m) => ({ default: m.DriveDialog })));

const PANELS: RailItem<PanelId>[] = [
  { id: "parts", icon: "layers", label: "Browser" },
  { id: "library", icon: "shapes", label: "Library" },
  { id: "robot", icon: "screw", label: "Catalogue" },
  { id: "history", icon: "history", label: "History" },
  { id: "print", icon: "printer", label: "Print" },
];

const THEME_LABEL: Record<ThemeSetting, string> = { system: "Match the system", light: "Light", dark: "Dark", holoroom: "Holoroom" };

const NO_PICK = () => {};
const NARROW = "(max-width: 899px)";
const TIMELINE_KEY = "bettercad.timeline";
const PROPS_HIDDEN_KEY = "bettercad.props.hidden";
const EPROPS_HIDDEN_KEY = "bettercad.props.hidden.electronics";

const ORIENT_KEY = "bettercad.orientWeights";

/** The Export and Keyboard shortcuts dialogs load on first use, keeping the first-paint bundle in budget. */
const ExportDialog = lazy(() => import("../export/ExportDialog").then((m) => ({ default: m.ExportDialog })));
/** The Render view and its path tracer load on first Render (#197). */
const RenderPicture = lazy(() => import("../render/RenderView").then((m) => ({ default: m.RenderPicture })));
const RenderBar = lazy(() => import("../render/RenderView").then((m) => ({ default: m.RenderBar })));
const RenderRibbon = lazy(() => import("../render/RenderView").then((m) => ({ default: m.RenderRibbon })));
/** The render film strip and the top bar's wheel for background renders load with the strip's first shot. */
const RenderStrip = lazy(() => import("../render/RenderStrip").then((m) => ({ default: m.RenderStrip })));
const RenderWheel = lazy(() => import("../render/RenderStrip").then((m) => ({ default: m.RenderWheel })));
// Drawings (#555): the sheet, its bar and its set-up card load the first time a drawing opens.
const drawingCode = () => import("../drawing/DrawingView");
const DrawingPaper = lazy(() => drawingCode().then((m) => ({ default: m.DrawingPaper })));
const DrawingBar = lazy(() => drawingCode().then((m) => ({ default: m.DrawingBar })));
const DrawingRibbon = lazy(() => drawingCode().then((m) => ({ default: m.DrawingRibbon })));
const SheetCard = lazy(() => import("../drawing/SheetCard"));
// Electronics (#606): the schematic, the board and their cards load the first time a view opens. The shell keeps only
// the small view-state store, so the browser, the commands and the tabs can ask for a view.
/** A part's body on the board in 3D (not the board itself): what Connector opening cuts for. */
const isBoardPart = (p: { pcb?: boolean; id: string } | undefined) => !!p?.pcb && !p.id.endsWith("/board");
const electronicsCode = () => import("../electronics/Electronics");
const ElectronicsView = lazy(electronicsCode);
const ElectronicsRibbon = lazy(() => electronicsCode().then((m) => ({ default: m.ElectronicsRibbon })));
const ElectronicsProps = lazy(() => electronicsCode().then((m) => ({ default: m.ElectronicsProps })));
const ViewProps = lazy(() => import("../drawing/ViewProps").then((m) => ({ default: m.ViewProps })));
const SizeProps = lazy(() => import("../drawing/SizeProps"));
/** The Print panel loads when it first opens. */
const PrintPanel = lazy(() => import("../print/PrintPanel").then((m) => ({ default: m.PrintPanel })));
/** Importing a mesh or STEP file loads its code when you first do it (#320). */
const importFiles: typeof import("../files/importFiles").importFiles = (...a) => import("../files/importFiles").then((m) => m.importFiles(...a));
const ShortcutsDialog = lazy(() => import("./ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })));

/** The orientation score's weights (#103), kept per browser from Settings, Advanced. */
function readOrientWeights(): OrientWeights {
  try {
    const w = JSON.parse(localStorage.getItem(ORIENT_KEY) ?? "null") as Partial<OrientWeights> | null;
    if (w && (["contact", "overhang", "height"] as const).every((k) => typeof w[k] === "number" && w[k]! >= 0)) return w as OrientWeights;
  } catch {
    // Unreadable or blocked: the defaults.
  }
  return ORIENT_WEIGHTS;
}

/** A view setting kept between visits. Private windows can refuse storage: it then lasts for this visit. */
function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* lasts for this visit */
  }
}

/** A combine step: the first body keeps, the rest join, cut (grown by the fit's gap) or intersect it. */
function combineParams(target: string, tools: string[], op: CombineOp, keep: boolean, fit: FitChoice, print?: PrintSettings): CombineParams {
  const list = tools.map((t) => (op === "cut" ? cutTool(t, fit.fit, fit.gap, print) : { id: t, op }));
  return { mode: "combine", target, tools: list, keepTools: keep };
}

function useMedia(query: string) {
  const get = () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const change = () => setOn(mq.matches);
    mq.addEventListener?.("change", change);
    return () => mq.removeEventListener?.("change", change);
  }, [query]);
  return on;
}

/** The editor: composes the shell's slots and owns the document, the selection, the armed tool and the commands. */
export interface EditorProps {
  /** False while a page (library, account) covers the editor: its shortcuts stop. */
  active?: boolean;
  /** A model saved to the account to open ("#/edit/<id>"). */
  model?: string;
  /** A share link's token ("#/view/<token>"): the model read-only (#92). */
  share?: string;
  /** The share link is inside a frame on another page (#508): no top bar, panels or timeline. */
  frame?: boolean;
  /** A sample model to open as a new one ("#/sample/<id>", #99). */
  sample?: string;
  /** Snakie just sent a robot ("#/robot"). */
  robot?: boolean;
  /** An admin looking at someone's saved model ("#/admin/model/<id>"): read-only like a share link, leaving no trace. */
  inspect?: string;
  /** Jigsaw's front door ("#/jigsaw", #1085): opens on the Pieces stage, and the top bar shows only Electronics. */
  jigsaw?: boolean;
  /** Open in BetterCad: the same model, with every workspace. */
  onLeaveJigsaw?: () => void;
}

export function Editor({ active = true, model, share: shareToken, sample, robot, frame = false, inspect, jigsaw = false, onLeaveJigsaw }: EditorProps = {}) {
  // A share link and an admin's look open the same read-only way.
  const share = shareToken ?? inspect;
  const [store] = useState(() => createStore<ModelDoc>(newDoc()));
  const history = useSyncExternalStore(store.subscribe, store.history);
  const doc = history.present;

  // The timeline marker is view state: how many features are built. null means at the end, following new features.
  const [marker, setMarker] = useState<number | null>(null);
  const featureCount = doc.features.length;
  const at = marker === null ? featureCount : Math.min(marker, featureCount);
  // While the schematic or the PCB view covers the model, board changes do not rebuild the board in 3D on every
  // click: the model is built from the design as it was, and catches up when it is next looked at (#651).
  const covered = useSyncExternalStore(eui.subscribe, () => eui.get().view !== null);
  const heldDesign = useRef(doc.electronics);
  if (!covered || !heldDesign.current?.board !== !doc.electronics?.board) heldDesign.current = doc.electronics;
  const held = heldDesign.current;
  // While the design is held, a board change must leave the very same model document behind, or everything built
  // from it (the solids, the bodies in the view, the browser's rows) is made again for a change it cannot show.
  const heldDoc = useRef<ModelDoc | null>(null);
  const modelDoc = useMemo(() => {
    if (doc.electronics === held) return (heldDoc.current = doc);
    const was = heldDoc.current;
    const keys = Object.keys(doc) as (keyof ModelDoc)[];
    const same = was && was.electronics === held && Object.keys(was).length === keys.length && keys.every((k) => k === "electronics" || was[k] === doc[k]);
    return same ? was : (heldDoc.current = { ...doc, electronics: held });
  }, [doc, held]);
  // A board's parts get their true bodies (#752) once that code has loaded, with the first model that has a board.
  const [bodiesDrawn, setBodiesDrawn] = useState(drawsBodies);
  const hasBoard = !!modelDoc.electronics?.board;
  useEffect(() => {
    if (bodiesDrawn || !hasBoard) return;
    void import("@bettercad/electronics/pcb/bodies").then((m) => {
      drawBodiesWith(m.drawnBody);
      setBodiesDrawn(true);
    });
  }, [bodiesDrawn, hasBoard]);
  const built = useMemo(() => build(modelDoc, at), [modelDoc, at, bodiesDrawn]); // eslint-disable-line react-hooks/exhaustive-deps
  const parts = built.parts;
  const kernel = useKernel(modelDoc, at, parts, bodiesDrawn);
  const failed = useMemo(() => new Map([...built.failed, ...kernel.failed]), [built.failed, kernel.failed]);
  const failedRef = useRef(failed);
  failedRef.current = failed;
  const imports = useImportProgress({ bodies: kernel.bodies, failed: kernel.failed, parts, off: kernel.state.status === "failed" });
  const [activeFeature, setActiveFeature] = useState<string | null>(null);
  const [featureMenuAt, setFeatureMenuAt] = useState<{ id: string; at: ContextMenuState } | null>(null);
  /** The view's menu (a long press, or a right click): the parts it acts on, or none for the view's own. */
  const [viewMenuAt, setViewMenuAt] = useState<{ ids: string[]; at: ContextMenuState; face?: number } | null>(null);
  /** The sketch's right-click menu, on what is picked in the sketch. */
  const [sketchMenuAt, setSketchMenuAt] = useState<{ ids: string[]; at: ContextMenuState } | null>(null);
  const [featureRenameId, setFeatureRenameId] = useState<string | null>(null);
  const [timelineShown, setTimelineShownState] = useState(() => recall(TIMELINE_KEY) !== "off");
  const setTimelineShown = useCallback((on: boolean) => {
    setTimelineShownState(on);
    keep(TIMELINE_KEY, on ? "on" : "off");
  }, []);

  const narrow = useMedia(NARROW);
  const phone = useMedia("(max-width: 520px)");
  const ribbonOn = useRibbon();
  const [selection, setSelection] = useState<string[]>([]);
  // Move and Turn carry a body's rigid group, and every other picked part, so a whole component moves as one.
  const matesOf = useCallback(
    (id: string) => {
      const mates = rigidMates(built.rigid, id);
      if (selection.length < 2 || !selection.includes(id)) return mates;
      return [...new Set([...mates, ...selection.flatMap((s) => [s, ...rigidMates(built.rigid, s)])])];
    },
    [built.rigid, selection],
  );
  // The browser's origin planes on show, and its sketch or plane pick: view state, like the marker.
  const [originShown, setOriginShown] = useState<OriginItem[]>([]);
  const [browserPicked, setBrowserPicked] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelId | null>(() => (window.matchMedia?.(NARROW).matches ? null : "parts"));
  /** The Parameters dialog floats over the view, leaving the browser where it is. */
  const [paramsOpen, setParamsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Ask AI (Kev, 2026-12-07): open, with a description to start from when there is one.
  const [ai, setAiState] = useState<null | { start?: string }>(null);
  // Ask AI keeps building when its card is put away (Kev, 2026-12-19): the card hides and a small one shows it's busy.
  const [aiShown, setAiShown] = useState(true);
  const setAi = useCallback((next: null | { start?: string }) => {
    // Closing only puts the card away, so the conversation and a build in progress are there when it opens again (Kev,
    // 2026-12-19). A new start (Describe it with AI) goes in the box of the same conversation.
    if (next) {
      setAiShown(true);
      setAiState((had) => (had && !next.start ? had : next));
    } else setAiShown(false);
  }, []);
  const toggleAi = useCallback(() => setAi(aiRef.current && aiShownRef.current ? null : {}), [setAi]);
  const aiRef = useRef(ai);
  aiRef.current = ai;
  const aiShownRef = useRef(aiShown);
  aiShownRef.current = aiShown;
  const [propsOpen, setPropsOpen] = useState(false);
  // From 900px up the props panel shows unless put away; the choice lasts between visits. The electronics views keep
  // their own choice, so putting the panel away over the model never hides the inspector you change tracks in.
  const eview = useSyncExternalStore(eui.subscribe, () => eui.get().view);
  // Jigsaw opens on the Pieces stage (#1085).
  useEffect(() => {
    if (jigsaw) showPieces();
  }, [jigsaw]);
  const [hiddenIn, setHiddenIn] = useState(() => ({
    model: recall(PROPS_HIDDEN_KEY) === "1",
    electronics: recall(EPROPS_HIDDEN_KEY) === "1",
  }));
  const propsWhere: "electronics" | "model" = eview ? "electronics" : "model";
  const propsHidden = hiddenIn[propsWhere];
  const propsWhereNow = useRef(propsWhere);
  propsWhereNow.current = propsWhere;
  const setPropsHidden = useCallback((hidden: boolean) => {
    const where = propsWhereNow.current;
    setHiddenIn((h) => (h[where] === hidden ? h : { ...h, [where]: hidden }));
    keep(where === "electronics" ? EPROPS_HIDDEN_KEY : PROPS_HIDDEN_KEY, hidden ? "1" : "");
  }, []);
  const [tool, setTool] = useState<ToolId>("select");
  /** Extrude or Revolve started from the Surface tab (#870): the new body is a surface. */
  const [asSurface, setAsSurface] = useState(false);
  useEffect(() => {
    if (tool !== "extrude" && tool !== "revolve" && tool !== "sweep" && tool !== "loft") setAsSurface(false);
  }, [tool]);
  const [combineOp, setCombineOp] = useState<CombineOp>("join");
  const [keepTools, setKeepTools] = useState(false);
  const [combineFit, setCombineFit] = useState<FitChoice>(NO_FIT);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const whatsNew = useWhatsNew();
  const showWhatsNew = whatsNew.show;
  const [exportOpen, setExportOpen] = useState(false);
  /** The format the Export dialog opens on, when something other than your last choice asks (Render's glTF offer). */
  const [exportFormat, setExportFormat] = useState<ExportFormat | undefined>();
  /** Bodies exported from their right-click menu, or null for the whole model. */
  const [exportBodies, setExportBodies] = useState<{ ids: string[]; name?: string } | null>(null);
  // Render (#197): the session while the Render view is open, and where its camera got to.
  const [render, setRender] = useState<RenderSession | null>(null);
  const renderCam = useRef<CameraState | null>(null);
  // The drawing whose sheet covers the view (#559), and its set-up card: for a new drawing, or the open one's sheet.
  const [drawing, setDrawing] = useState<string | null>(null);
  /** How many marks, dimensions and views on the open drawing have lost what they show (#568). */
  const [drawingProblems, setDrawingProblems] = useState(0);
  /** The sheet of the open drawing that is showing (#572); the first when it is none of them. */
  const [drawingSheet, setDrawingSheet] = useState<string | null>(null);
  /** The view selected on the open sheet, whose style the properties panel shows. */
  const [drawingView, setDrawingView] = useState<string | null>(null);
  const [drawingSize, setDrawingSize] = useState<SelectedSize | null>(null);
  const [sheetCard, setSheetCard] = useState<"new" | "settings" | null>(null);
  const drawingApi = useRef<DrawingApi | null>(null);
  // Electronics (#617): the schematic or the board covers the view the way a drawing's sheet does (eview, above).
  // A pin, a part, a wire or a track double-clicked in the electronics views opens the inspector on it.
  const pinAsk = useSyncExternalStore(eui.subscribe, () => (eui.get().pin?.n ?? 0) + eui.get().inspect);
  const [drawingTool, setDrawingTool] = useState<DrawingTool | null>(null);
  // Report a problem (#109): open, and the error that offered it, if one did.
  const [report, setReport] = useState<{ prefill?: string } | null>(null);
  const [crash, setCrash] = useState<Caught | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  // Make external: the component being saved as a model of its own and linked back in.
  const [externalId, setExternalId] = useState<string | null>(null);
  // The model picker (#480) beside the browser: folded to a tab until opened.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // Send to kevsrobots: the build steps to a kevsrobots project.
  const [sendOpen, setSendOpen] = useState(false);
  const [inactive, setInactive] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const { theme, setTheme, resolved } = useTheme();
  const [status, say, toast] = useStatus();

  const activeRef = useRef(active);
  activeRef.current = active;
  // The registry reads the latest state through a ref, so commands are registered once.
  const measuresRef = useRef(new Map<string, { area: number; bbox: Box3 }>());
  const live = useRef({ doc, parts, marker, at, selection, tool, dialogOpen: false, drawing: false, electronics: false, sketching: false, placing: false });
  live.current = {
    doc,
    parts,
    marker,
    at,
    selection,
    tool,
    dialogOpen: paletteOpen || shortcutsOpen || aboutOpen || whatsNew.open || exportOpen || report !== null || sheetCard !== null || externalId !== null,
    drawing: drawing !== null,
    electronics: eview !== null,
    sketching: live.current.sketching,
    placing: live.current.placing,
  };
  const [registry] = useState(() =>
    createRegistry((): CommandContext => ({
      hasSelection: live.current.selection.length > 0,
      inSketch: live.current.sketching,
      toolActive: live.current.tool !== "select",
      canUndo: store.canUndo(),
      canRedo: store.canRedo(),
      dialogOpen: live.current.dialogOpen,
      inDrawing: live.current.drawing,
      inElectronics: live.current.electronics,
    })),
  );
  // Re-render when commands are added or run, so enabled states stay fresh.
  useSyncExternalStore(registry.subscribe, registry.version);

  // The action log for problem reports (#109): commands as they run, and timeline edits by feature id and type.
  useEffect(() => registry.onRun((id) => actionLog.record({ id })), [registry]);
  useEffect(() => {
    let before = store.get();
    return store.subscribe(() => {
      const now = store.get();
      if (now === before) return;
      const detail = editSummary(before, now);
      before = now;
      if (detail) actionLog.record({ id: "edit", detail });
    });
  }, [store]);
  useEffect(() => {
    const off = onCaught((c) => setCrash(c));
    const unwatch = watchWindow();
    return () => {
      off();
      unwatch();
    };
  }, []);

  // Drop selected ids that no longer exist (after undo, delete, open).
  useEffect(() => {
    setSelection((s) => {
      const kept = s.filter((id) => parts.some((p) => p.id === id));
      return kept.length === s.length ? s : kept;
    });
  }, [parts]);

  // After an undo the marker can sit past the end; it then follows the end again.
  useEffect(() => {
    if (marker !== null && marker >= featureCount) setMarker(null);
  }, [marker, featureCount]);

  /**
   * Records a modelling change. New features go in at the marker when the model is rolled back, and the marker moves
   * past them, the way Fusion inserts into the timeline.
   */
  const record = useCallback(
    (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string, coalesceKey?: string) => {
      const before = store.get().features.length;
      const m = live.current.marker;
      store.edit((d) => fn(d, m ?? undefined), label, coalesceKey);
      const grew = store.get().features.length - before;
      if (grew > 0 && m !== null) setMarker(Math.min(m, before) + grew);
    },
    [store],
  );

  const moveMarker = useCallback(
    (to: number) => {
      const n = store.get().features.length;
      const clamped = Math.max(0, Math.min(n, to));
      setMarker(clamped >= n ? null : clamped);
    },
    [store],
  );

  const vp = useViewport({
    doc,
    parts,
    selection,
    setSelection,
    tool,
    theme: resolved,
    record,
    editDoc: store.edit,
    locked: store.isLocked,
    say,
    matesOf,
    render,
  });
  live.current.dialogOpen ||= vp.namingOpen;

  // Render (#197): a path-traced picture over the view. It starts from the modelling camera, and the modelling view
  // follows wherever you orbited it when you come back.
  const openRender = (style?: RenderStyle) => {
    renderCam.current = vp.ref.current?.camera() ?? null;
    setDrawing(null);
    // The session's settings load with the first render, to keep them out of first paint.
    void import("../render/session").then((m) => setRender(m.renderSession(style)));
  };
  const closeRender = () => {
    const c = renderCam.current;
    setRender(null);
    if (c) vp.ref.current?.setCamera(c, false);
  };
  // Drawings (#555). A drawing opens the way a sketch does: its sheet takes the view until you finish it.
  const shownDrawing = drawing ? doc.drawings?.find((d) => d.id === drawing) : undefined;
  useEffect(() => {
    // Undo, or opening another model, can take the open drawing away.
    if (drawing && !shownDrawing) setDrawing(null);
    if (!drawing) setDrawingTool(null);
  }, [drawing, shownDrawing]);
  const kernelView = kernel.call;
  const viewCall = useCallback<ViewCall>((p) => kernelView("view", p), [kernelView]);
  // One view over the model at a time: opening the schematic or the board finishes a drawing, and the other way round.
  useEffect(() => {
    if (eview) setDrawing(null);
  }, [eview]);
  useEffect(() => {
    if (drawing) showView(null);
  }, [drawing]);
  // Another model opened under the view: go back to its 3D view. A model that has just opened has nothing to undo.
  const lastDoc = useRef(doc);
  useEffect(() => {
    if (lastDoc.current !== doc && !store.canUndo() && !store.canRedo()) eui.reset();
    lastDoc.current = doc;
  }, [doc, store]);
  useEffect(() => {
    if (!pinAsk) return;
    setPropsOpen(true);
    setPropsHidden(false);
  }, [pinAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => eui.reset(), []);
  const editDesign: EEdit = (change, label, key) =>
    // Loaded by now, since only the open view edits; the wait keeps the design's code out of the shell.
    void electronicsCode().then((m) => store.edit(m.onDesign(change), label, key));
  // Use as PCB profile: a body (its biggest flat face, or the face right-clicked) or a sketch shapes the board, which
  // then follows it. The code loads when it is used, or when the model has a board that follows something.
  const shapeBoardFrom = (source: { body: string; face?: number } | { sketch: string }, name: string) =>
    void import("../electronics/follow").then((m) => {
      const sk = "sketch" in source ? built.sketches.find((x) => x.id === source.sketch) : undefined;
      const change = m.profileChange(sk ? { sketch: sk } : (source as { body: string; face?: number }), kernel.bodies);
      if (typeof change === "string") return say(change, true);
      editDesign(change, `Use ${name} as the PCB profile`);
      say(`The board takes its shape from ${name} and follows it when it changes.`);
    });
  const follows = doc.electronics?.board?.outlineFrom;
  const goneSaid = useRef("");
  useEffect(() => {
    // Only the model as it is now: a timeline rolled back does not reshape the board.
    if (!follows || at !== featureCount || files.shared) return;
    let on = true;
    void import("../electronics/follow").then((m) => {
      if (!on) return;
      const now = store.get().electronics;
      const next = m.catchUp(now, built.sketches, kernel.bodies, new Set(parts.map((p) => p.id)));
      const what = follows.sketch ? "sketch" : "face";
      if (next === "gone") {
        if (goneSaid.current !== (follows.sketch ?? follows.face))
          say(`The ${what} the board's shape follows is gone. The board keeps its last shape; choose another in Board setup.`, true);
        goneSaid.current = follows.sketch ?? follows.face ?? "";
      } else {
        goneSaid.current = "";
        // Part of the change that moved the face, so one undo takes back both.
        if (next) store.amend((d) => (d.electronics === now ? { ...d, electronics: next } : d));
      }
    });
    return () => {
      on = false;
    };
  }, [follows, kernel.bodies, built.sketches, at, featureCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const onDrawingSheet = (change: (s: DrawingSheet) => DrawingSheet, label: string) =>
    void drawingCode().then((m) => shownDrawing && store.edit(...m.sheetEdit(shownDrawing, change, label, drawingSheet)));
  // The Drawing tab and the drawing's bar share their buttons.
  const isNote = (t: DrawingTool): t is NoteTool => t.startsWith("note-");
  const drawingBar = {
    baseView: drawingTool === "base",
    onBaseView: () => setDrawingTool((t) => (t === "base" ? null : "base")),
    projectedView: drawingTool === "projected",
    onProjectedView: () => setDrawingTool((t) => (t === "projected" ? null : "projected")),
    dimension: drawingTool === "dimension",
    onDimension: () => setDrawingTool((t) => (t === "dimension" ? null : "dimension")),
    onExport: () => setDrawingTool("export"),
    mark:
      drawingTool &&
      drawingTool !== "base" &&
      drawingTool !== "projected" &&
      drawingTool !== "export" &&
      drawingTool !== "dimension" &&
      drawingTool !== "auto" &&
      drawingTool !== "section" &&
      drawingTool !== "detail" &&
      drawingTool !== "break" &&
      !isNote(drawingTool)
        ? drawingTool
        : null,
    note: drawingTool && isNote(drawingTool) ? drawingTool : null,
    onNote: (t: DrawingTool) => setDrawingTool((was) => (was === t ? null : t)),
    cut: drawingTool === "section" || drawingTool === "detail" || drawingTool === "break" ? drawingTool : null,
    onCut: (t: DrawingTool) => setDrawingTool((was) => (was === t ? null : t)),
    onMark: (t: DrawingTool) => setDrawingTool((was) => (was === t ? null : t)),
    onAutoMarks: () => drawingApi.current?.autoMarks(),
    onPartsList: () => drawingApi.current?.partsList(),
    onBalloons: () => drawingApi.current?.autoBalloons(),
    onArrange: () => drawingApi.current?.arrange(),
    auto: drawingTool === "auto",
    onAuto: () => setDrawingTool((t) => (t === "auto" ? null : "auto")),
    onSettings: () => setSheetCard("settings"),
    onFit: () => drawingApi.current?.fit(),
  };
  const enterDrawing = (id: string) => {
    setRender(null);
    setTool("select");
    setSelection([]);
    setDrawing(id);
  };
  const onDrawing = (act: "new" | "open" | "settings" | "rename" | "delete" | "everyPart" | "fromSketches", id?: string, name?: string) => {
    if (live.current.sketching) return say("Finish the sketch first.");
    if (act === "new") return setSheetCard("new");
    if (act === "everyPart" || act === "fromSketches") return pageEach(act);
    if (!id) return;
    if (act === "open" || act === "settings") {
      enterDrawing(id);
      if (act === "settings") setSheetCard("settings");
      return;
    }
    void drawingCode().then((m) => store.edit(...m.drawingChange(id, act, name)));
  };
  /** The set-up card's Done: makes the drawing and opens it, or changes the open sheet. */
  const sheetChosen = (choice: SheetChoice) => {
    const making = sheetCard === "new";
    setSheetCard(null);
    void drawingCode().then((m) => {
      if (!making) return shownDrawing && store.edit(...m.sheetChange(shownDrawing, choice, drawingSheet));
      void m.startDrawing(store, choice, account?.name, viewCall, at).then(enterDrawing);
    });
  };
  /**
   * Drawing of every part (#574) and Drawing from sketches: one drawing with a page for each part, or each sketch,
   * that has none of its name yet. The drawing opens when it is made.
   */
  const pageEach = (act: "everyPart" | "fromSketches") => {
    if (files.shared) return;
    const open = (id: string | undefined) => id && enterDrawing(id);
    if (act === "everyPart")
      void import("../drawing/everyPart").then((m) =>
        m.makeEveryPart(store, parts, built.components, built.tracks ?? [], viewCall, at, say, account?.name).then(open),
      );
    else void import("../drawing/fromSketches").then((m) => m.makeFromSketches(store, built.sketches, viewCall, at, say, account?.name).then(open));
  };
  const onRenderCamera = useCallback((c: CameraState) => {
    renderCam.current = c;
  }, []);
  // Called straight from the click, before the picture is ready, so the browser still lets it ask where to save.
  // A sketch's flat outlines for a cutter (Cricut, laser). The writer loads on click; the picker opens straight away.
  const exportSketchDxf = (s: Sketch, name: string) => {
    const dxf = import("@bettercad/sketch/dxf").then((m) => m.sketchDxf(s));
    const data = dxf.then((d) => new TextEncoder().encode(d.text).buffer as ArrayBuffer);
    files.store.saveFiles([{ name: `${name}.dxf`, data, mime: "image/vnd.dxf" }]).then(
      (saved) => saved && dxf.then((d) => say(`Saved ${saved.names[0]}${d.note}`)),
      () => say(`Couldn't export ${name}`),
    );
  };
  const saveRender = async (png: Promise<Blob>, size: SaveSize) => {
    const name = `${live.current.doc.name}${size === "view" ? "" : size === "double" ? " 2x" : " 4K"}.png`;
    const saved = await files.store.saveFiles([{ name, data: png.then((b) => b.arrayBuffer()), mime: "image/png" }]);
    if (saved) say(`Saved ${saved.names[0]}`);
  };
  // Draw on's video (the Render view's build-up animation): asked for on the click, recorded while the picker is open.
  const saveVideo = async (video: Promise<Blob | null>, ext: "mp4" | "webm", name = "draw on") => {
    const data = video.then((b) => {
      if (!b) throw new Error("No video");
      return b.arrayBuffer();
    });
    data.catch(() => {});
    try {
      const saved = await files.store.saveFiles([{ name: `${live.current.doc.name} ${name}.${ext}`, data, mime: `video/${ext}` }]);
      if (saved) say(`Saved ${saved.names[0]}`);
    } catch {
      say("Your browser couldn't record the video");
    }
  };
  useEffect(() => registry.register(vp.commands), [registry, vp.commands]);

  const [livePose, setLivePose] = useState<Pose | null>(null);
  const pose = livePose ?? doc.pose;
  const livePoseRef = useRef(livePose);
  livePoseRef.current = livePose;
  // Drive links (#194): the pose keeps the driving joints' values; the driven ones follow.
  const shownPose = useMemo(() => resolvePose(built.drives, pose), [built.drives, pose]);
  const nesting = useMemo(() => poseNesting(built), [built]);
  const linkMoves = useMemo(() => linkTransforms(built.joints, shownPose, nesting), [built.joints, shownPose, nesting]);
  /**
   * Posed, a component's bodies, sketches and construction ride on it. The model stays posed while you sketch, extrude
   * or revolve, as in Fusion, so what you draw lands where you see it; other tools work on it at home.
   */
  const poseOn = POSED_TOOLS.has(tool);
  // Tracks run round their wheels as the wheels turn; the maths loads only for a model with a track.
  const [trackMotion, setTrackMotion] = useState<typeof import("@bettercad/kernel/track-motion") | null>(null);
  const hasTracks = !!built.tracks?.length;
  useEffect(() => {
    if (hasTracks && !trackMotion) void import("@bettercad/kernel/track-motion").then(setTrackMotion);
  }, [hasTracks, trackMotion]);
  const wheelTurns = useMemo(() => trackMotion && new trackMotion.WheelTurns(), [trackMotion]);
  const trackMoves = useMemo(
    () =>
      poseOn && trackMotion && wheelTurns && built.tracks?.length
        ? trackMotion.trackMoves(built.tracks, built.joints, built.links, shownPose, linkMoves, wheelTurns)
        : null,
    [poseOn, trackMotion, wheelTurns, built.tracks, built.joints, built.links, shownPose, linkMoves],
  );
  // The wheels that drive a track can play, to watch it run round.
  const trackDrivers = useMemo(
    () => (trackMotion && built.tracks?.length ? built.tracks.flatMap((t) => trackMotion.trackDrive(t, built.joints, built.links)?.joint.id ?? []) : undefined),
    [trackMotion, built.tracks, built.joints, built.links],
  );
  /** Each posed body's move from home, so a face or point picked on it can be taken back home. */
  const bodyMoves = useMemo(() => {
    const m = new Map<string, Mat4>();
    if (poseOn) for (const l of built.links) for (const id of l.parts) if (linkMoves.has(l.id)) m.set(id, linkMoves.get(l.id)!);
    if (trackMoves) for (const [id, t] of trackMoves) m.set(id, t);
    return m;
  }, [poseOn, built.links, linkMoves, trackMoves]);
  // A sketch on a face rides on the body it sits on, whichever component it is filed under (older models filed it
  // under the active one); any other sketch rides on its own component.
  const posedSketches = useMemo(() => {
    const m = new Map<string, Mat4>();
    for (const s of built.sketches) {
      const p = s.sketch.plane;
      const move = p.kind === "face" ? bodyMoves.get(p.face.body) : poseOn && s.component ? linkMoves.get(s.component) : undefined;
      if (move) m.set(s.id, move);
    }
    return m;
  }, [poseOn, built.sketches, linkMoves, bodyMoves]);
  const shownSketches = useMemo(() => built.sketches.filter((s) => !doc.looks[s.id]?.hidden), [built.sketches, doc.looks]);
  const browserConstruct = useMemo(
    () =>
      doc.features.slice(0, at).flatMap((f) =>
        f.type === "construct" && !f.suppressed
          ? [
              {
                id: f.id,
                name: f.name,
                what: kindInfo(f.kind).what,
                hidden: !!doc.looks[f.id]?.hidden,
                warning: failed.get(f.id),
                component: (doc.owners && f.id in doc.owners ? doc.owners[f.id] : f.component) ?? undefined,
              },
            ]
          : [],
      ),
    [doc.features, doc.looks, doc.owners, at, failed],
  );
  const browserSketches = useMemo(
    () => built.sketches.map((s) => ({ id: s.id, name: s.name, hidden: !!doc.looks[s.id]?.hidden, warning: failed.get(s.id), component: s.component })),
    [built.sketches, doc.looks, failed],
  );
  const sketch = useSketch({
    store,
    record,
    doc,
    built: shownSketches,
    placed: built.sketches,
    posed: posedSketches,
    bodyMoves,
    view: vp.ref,
    picking: tool === "sketch",
    onStarted: () => setTool("select"),
    say,
    theme: resolved,
    construct: built.construct,
    onConstructHover: (id) => setConstructHover(id),
  });
  live.current.sketching = sketch.editing;
  // While a sketch is open the model rolls back to just after it, as in Fusion: later steps (made from it) hide, so
  // their edges can't be projected into it or picked, and they rebuild when it finishes.
  const rolledFor = useRef<{ id: string; back: number | null } | null>(null);
  useEffect(() => {
    const id = sketch.editingId;
    if (id && rolledFor.current?.id !== id) {
      const fs = store.get().features;
      const i = fs.findIndex((f) => f.id === id);
      const now = live.current.marker;
      rolledFor.current = { id, back: rolledFor.current?.back ?? now };
      if (i >= 0 && i + 1 < (now ?? fs.length)) setMarker(i + 1);
    } else if (!id && rolledFor.current) {
      const back = rolledFor.current.back;
      rolledFor.current = null;
      setMarker(back);
    }
  }, [sketch.editingId, store]);
  useEffect(() => registry.register(sketch.commands), [registry, sketch.commands]);

  /** The built bodies' boxes, for the bodies an extrude cut touches. */
  const bounds = useMemo(() => new Map([...kernel.bodies].map(([id, b]) => [id, b.measure.bbox])), [kernel.bodies]);
  const browserDecals = useMemo(
    () => (built.decals ?? []).map((d) => ({ id: d.id, name: d.name, part: d.part, hidden: !!doc.looks[d.id]?.hidden })),
    [built.decals, doc.looks],
  );
  // Decals (#263) on the faces they sit on now, found again by name; hidden ones (their eye in the browser) left off.
  const viewDecals = useMemo<ViewDecal[]>(
    () =>
      (built.decals ?? []).flatMap((d) => {
        const data = doc.blobs?.[d.image.blob];
        if (!data || doc.looks[d.id]?.hidden) return [];
        const names = kernel.bodies.get(d.part)?.names?.faces;
        const i = d.faceName && names ? names.indexOf(d.faceName) : -1;
        return [{ id: d.id, part: d.part, face: i >= 0 ? i : d.face, at: d, image: decalUrl(d.image.type, d.image.blob, data) }];
      }),
    [built.decals, doc.blobs, doc.looks, kernel.bodies],
  );
  // The board's copper and silkscreen (#650), painted when there is a Board step and laid on its faces like decals.
  const [boardDecals, setBoardDecals] = useState<ViewDecal[]>([]);
  useEffect(() => {
    const step = built.boards?.[0];
    const body = step && kernel.bodies.get(step.body);
    const part = step && built.parts.find((p) => p.id === step.body);
    const design = held;
    if (!step || !body || !part || !design?.board) return setBoardDecals((was) => (was.length ? [] : was));
    let live = true;
    void import("../electronics/boardPicture").then((m) => live && setBoardDecals(m.boardDecals(design, step.id, body, part)));
    return () => {
      live = false;
    };
  }, [built.boards, built.parts, kernel.bodies, held]);
  const allDecals = useMemo(() => (boardDecals.length ? [...viewDecals, ...boardDecals] : viewDecals), [viewDecals, boardDecals]);
  // What a render draws: the shown bodies, each with the pictures on its faces (decals, and a board's copper, #654).
  const toRender = (): RenderBody[] =>
    parts
      .filter((p) => !p.hidden && !p.hole)
      .flatMap((p) => {
        const b = kernel.bodies.get(p.id);
        if (!b) return [];
        const decals = allDecals.filter((d) => d.part === p.id).map((d) => ({ mesh: b.mesh, face: d.face, at: d.at, image: d.image }));
        return [
          { id: p.id, mesh: b.mesh, matrix: new Matrix4(), colour: p.colour, finish: p.finish, catalogue: p.catalogue, ...(decals.length ? { decals } : {}) },
        ];
      });
  const renderBodies = useMemo<RenderBody[]>(() => (render ? toRender() : []), [render, parts, kernel.bodies, allDecals]); // eslint-disable-line react-hooks/exhaustive-deps
  // Canvases (#248) to trace over; hidden ones left off.
  const viewCanvases = useMemo(
    () => ({
      list: (doc.canvases ?? []).flatMap((c) => {
        const data = doc.blobs?.[c.image.blob];
        return data && !c.hidden ? [{ id: c.id, plane: c.plane, at: c, opacity: c.opacity, image: decalUrl(c.image.type, c.image.blob, data) }] : [];
      }),
      construct: built.construct,
    }),
    [doc.canvases, doc.blobs, built.construct],
  );
  const extrude = useExtrude({
    kind: "extrude",
    store,
    record,
    doc,
    sketches: built.sketches,
    posed: posedSketches,
    bodyMoves,
    parts,
    bounds,
    selection,
    view: vp.ref,
    active: tool === "extrude" && !sketch.editing,
    onClose: () => setTool("select"),
    surface: asSurface,
    say,
    theme: resolved,
  });
  useEffect(() => registry.register(extrude.commands), [registry, extrude.commands]);

  const revolve = useExtrude({
    kind: "revolve",
    store,
    record,
    doc,
    sketches: built.sketches,
    posed: posedSketches,
    bodyMoves,
    parts,
    bounds,
    selection,
    view: vp.ref,
    active: tool === "revolve" && !sketch.editing,
    onClose: () => setTool("select"),
    surface: asSurface,
    say,
    theme: resolved,
    construct: built.construct,
    // Declared further down; called only on pointer moves, after the first render.
    onConstructHover: (id) => setConstructHover(id),
  });
  useEffect(() => registry.register(revolve.commands), [registry, revolve.commands]);

  // While an extrude or revolve changes bodies, the bodies it changes are the selection, so they light up in the view
  // and the browser; a click on a body in the browser picks it for the step instead of selecting it.
  const profileStep = extrude.targeting ? extrude : revolve.targeting ? revolve : null;
  const stepTargets = profileStep?.targets.join(" ");
  useEffect(() => {
    if (stepTargets) setSelection(stepTargets.split(" "));
  }, [stepTargets]);
  useEffect(() => {
    void loadExtrudeBar();
    void loadSketchUI();
  }, []);
  const selectFromBrowser = useCallback(
    (ids: string[]) => {
      if (!profileStep) return setSelection(ids);
      if (ids.length === 1) profileStep.toggleTarget(ids[0]!);
      else if (ids.length) profileStep.setTargets(ids);
    },
    [profileStep],
  );

  const pushpull = usePushPull({
    store,
    record,
    doc,
    parts,
    meshes: kernel.bodies,
    view: vp.ref,
    active: tool === "pushpull" && !sketch.editing,
    onClose: () => setTool("select"),
    say,
  });

  const measure = useMeasure({ doc, parts, view: vp.ref, active: tool === "measure" && !sketch.editing, measure: kernel.measure });

  const hole = useHole({
    store,
    record,
    doc,
    parts,
    view: vp.ref,
    active: tool === "hole" && !sketch.editing,
    onClose: () => setTool("select"),
    say,
  });

  const coil = useCoil({
    store,
    record,
    doc,
    parts,
    view: vp.ref,
    active: tool === "coil" && !sketch.editing,
    onClose: () => setTool("select"),
    say,
  });

  const mount = useMount({
    store,
    record,
    doc,
    parts,
    view: vp.ref,
    active: tool === "mount" && !sketch.editing,
    onClose: () => setTool("select"),
    say,
  });

  // The Gear tool (#191) loads with its panel; the editor keeps a handle for Enter and the help line.
  const gearApi = useRef<{ done(): void } | null>(null);
  const [gearEdit, setGearEdit] = useState<{ id: string; isNew?: boolean } | null>(null);
  const gearEdited = useCallback(() => setGearEdit(null), []);
  const [gearUiHelp, setGearHelp] = useState<string | null>(null);

  // The Canvas tool (#248) loads with its panel; the browser's changes to canvases load with it too.
  const canvasApi = useRef<{ done(): void } | null>(null);
  const [canvasEdit, setCanvasEdit] = useState<string | null>(null);
  const canvasEdited = useCallback(() => setCanvasEdit(null), []);
  const [canvasUiHelp, setCanvasHelp] = useState<string | null>(null);
  const onCanvas = (id: string, act: "hide" | "edit" | "rename" | "delete", name?: string) => {
    if (act === "edit") {
      setTool("canvas");
      return setCanvasEdit(id);
    }
    void import("../canvas/canvas").then((m) => store.edit(...m.browserChange(store.get(), id === ROW.canvases ? null : id, act, name)));
  };

  // The Decal tool (#263) loads with its panel too.
  const decalApi = useRef<{ done(): void } | null>(null);
  const [decalEdit, setDecalEdit] = useState<string | null>(null);
  const decalEdited = useCallback(() => setDecalEdit(null), []);
  const [decalUiHelp, setDecalHelp] = useState<string | null>(null);

  // The Joint tool (#172) loads with its panel; the editor keeps what Enter, the help line and the timeline need.
  const jointApi = useRef<JointSession | null>(null);
  const [jointUi, setJointUi] = useState<JointUi | null>(null);
  // Recognise features (#446): the imported mesh whose holes are being found.
  const [recognising, setRecognising] = useState<{ id: string; name: string } | null>(null);
  const recogniseOk = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (tool !== "select") setRecognising(null);
  }, [tool]);
  const [jointEdit, setJointEdit] = useState<string | null>(null);
  const jointEdited = useCallback(() => setJointEdit(null), []);
  const jointHelp = tool === "joint" ? (jointUi?.help ?? null) : null;
  // The Loft tool (#399) loads with its panel too.
  const loftApi = useRef<{ done(): void } | null>(null);
  const [loftEdit, setLoftEdit] = useState<string | null>(null);
  const loftEdited = useCallback(() => setLoftEdit(null), []);
  const [loftUiHelp, setLoftHelp] = useState<string | null>(null);
  const loftHelp = tool === "loft" ? loftUiHelp : null;
  // The Sweep tool (#400) too.
  const sweepApi = useRef<{ done(): void } | null>(null);
  const [sweepEdit, setSweepEdit] = useState<string | null>(null);
  const sweepEdited = useCallback(() => setSweepEdit(null), []);
  const [sweepUiHelp, setSweepHelp] = useState<string | null>(null);
  const sweepHelp = tool === "sweep" ? sweepUiHelp : null;
  // And Split body (#406).
  const splitApi = useRef<{ done(): void } | null>(null);
  const [splitEdit, setSplitEdit] = useState<string | null>(null);
  const splitEdited = useCallback(() => setSplitEdit(null), []);
  const [splitUiHelp, setSplitHelp] = useState<string | null>(null);
  const splitHelp = tool === "split" ? splitUiHelp : null;
  // And the Surface tab's tools (#842): one piece of code for both, loaded when either is picked.
  const surfaceTool =
    tool === "offsetSurface" ||
    tool === "thicken" ||
    tool === "patch" ||
    tool === "stitch" ||
    tool === "unstitch" ||
    tool === "trim" ||
    tool === "extend" ||
    tool === "untrim" ||
    tool === "mergeFaces" ||
    tool === "closeHoles" ||
    tool === "ruled" ||
    tool === "boundaryFill" ||
    tool === "deleteFace" ||
    tool === "replaceFace"
      ? tool
      : null;
  const surfaceApi = useRef<{ done(): void } | null>(null);
  const [surfaceEdit, setSurfaceEdit] = useState<SurfaceFeature | FinishFeature | null>(null);
  const surfaceEdited = useCallback(() => setSurfaceEdit(null), []);
  const [surfaceUiHelp, setSurfaceHelp] = useState<string | null>(null);
  const [surfaceShow, setSurfaceShow] = useState<SurfaceShow | null>(null);
  const surfaceHelp = surfaceTool ? surfaceUiHelp : null;
  // Check geometry (#861) says what it is waiting for.
  const [checkUiHelp, setCheckHelp] = useState<string | null>(null);
  const [reduceUiHelp, setReduceHelp] = useState<string | null>(null);
  const checkHelp =
    tool === "checkGeometry"
      ? checkUiHelp
      : tool === "reduce" || tool === "separate" || tool === "smooth" || tool === "weld" || tool === "remesh" || tool === "meshScale" || tool === "tessellate"
        ? reduceUiHelp
        : null;

  // Construction geometry (#265): the Construct menu arms the tool for one kind.
  const [constructKind, setConstructKind] = useState<ConstructKind | null>(null);
  const [constructHover, setConstructHover] = useState<string | null>(null);
  const construct = useConstruct({
    store,
    record,
    doc,
    parts,
    construct: built.construct,
    view: vp.ref,
    armed: tool === "construct" && !sketch.editing,
    kind: tool === "construct" ? constructKind : null,
    onClose: () => setTool("select"),
    say,
    onHover: setConstructHover,
    measure: kernel.measure,
  });
  const pickRow = construct.pickRow;
  // A Mirror picking its plane: set once the Pattern tool is made, further down.
  const mirrorAcrossRef = useRef<(id: string) => boolean>(() => false);
  /**
   * The Construct tool takes a construction step or an origin plane, axis or point clicked in the browser; a Mirror
   * picking its plane takes a construction or origin plane.
   */
  const onRowPick = useCallback(
    (id: string) => {
      const o = planeOf(id) ?? axisOf(id) ?? (id === ROW.point ? "O" : null);
      return pickRow(o ? `origin:${o}` : id) || mirrorAcrossRef.current(planeOf(id) ? `origin:${planeOf(id)}` : id);
    },
    [pickRow],
  );
  const startConstruct = useCallback((k: ConstructKind) => {
    setConstructKind(k);
    setTool("construct");
  }, []);

  // Posing (#173): a live pose while a slider moves, kept in the model when it stops. Shown with the Select tool only, so
  // tools that pick and move bodies work on them where they really are.
  const posing = tool === "select" && !sketch.editing;
  const drivesRef = useRef({ joints: built.joints, drives: built.drives });
  drivesRef.current = { joints: built.joints, drives: built.drives };
  const changePose = useCallback(
    (id: string, value: number) =>
      setLivePose((p) => {
        const now = { ...(p ?? live.current.doc.pose) };
        const { joints, drives } = drivesRef.current;
        const to = driveTo(joints, drives, now, id, value);
        if (to.id !== id) delete now[id];
        return { ...now, [to.id]: to.value };
      }),
    [],
  );
  const commitPose = useCallback(
    (id: string, value: number) => {
      // A shared or old version can still be posed; the pose just isn't kept.
      if (store.isLocked()) return changePose(id, value);
      const name = live.current.doc.features.find((f) => f.id === id)?.name ?? "the joint";
      store.edit((d) => setPose(d, id, value), `Move ${name}`, `pose-${id}`);
      store.seal();
      setLivePose(null);
    },
    [store, changePose],
  );
  const homeJoints = useCallback(() => {
    setLivePose(null);
    if (!store.isLocked() && live.current.doc.pose) store.edit(homePose, "Move the joints home");
    say("The joints are home");
  }, [store, say]);
  // Named poses (#177): going to one moves the joints there over 300 ms (at once with reduced motion), as one undo step.
  const poseAnim = useRef(0);
  useEffect(() => () => cancelAnimationFrame(poseAnim.current), []);
  const goToPose = useCallback(
    (id: string | null) => {
      const d = live.current.doc;
      const found = id ? namedPoseValues(d, id) : { values: {}, dropped: [] };
      if (!found) return;
      const name = id ? (d.poses?.find((x) => x.id === id)?.name ?? "the pose") : "Home";
      const target = found.values;
      const from: Pose = { ...(livePoseRef.current ?? d.pose) };
      const finish = () => {
        if (store.isLocked()) return setLivePose(target);
        store.edit((x) => ({ ...x, pose: Object.keys(target).length ? target : undefined }), `Go to ${name}`);
        store.seal();
        setLivePose(null);
      };
      const n = found.dropped.length;
      say(n ? `Went to ${name}. ${n === 1 ? "1 joint it had is" : `${n} joints it had are`} gone, so left out.` : `Went to ${name}`);
      cancelAnimationFrame(poseAnim.current);
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return finish();
      const keys = [...new Set([...Object.keys(from), ...Object.keys(target)])];
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / 300);
        const e = t * t * (3 - 2 * t);
        if (t >= 1) return finish();
        setLivePose(Object.fromEntries(keys.map((k) => [k, (from[k] ?? 0) + ((target[k] ?? 0) - (from[k] ?? 0)) * e])));
        poseAnim.current = requestAnimationFrame(step);
      };
      poseAnim.current = requestAnimationFrame(step);
    },
    [store, say],
  );
  const samePose = (a: Pose | undefined, b: Pose | undefined) => {
    for (const k of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) if (Math.abs((a?.[k] ?? 0) - (b?.[k] ?? 0)) > 1e-6) return false;
    return true;
  };
  const atPose = livePose ? null : samePose(doc.pose, {}) ? "home" : (doc.poses?.find((x) => samePose(doc.pose, x.values))?.id ?? null);
  const posesProps = {
    poses: doc.poses?.map((x) => ({ id: x.id, name: x.name })),
    atPose,
    onPose: goToPose,
    onSavePose: () => handlers.current.savePose(),
    onUpdatePose: (id: string) => {
      const x = live.current.doc.poses?.find((q) => q.id === id);
      if (!x) return;
      store.edit((d) => savePose(d, { ...x, values: d.pose ?? {} }), `Update ${x.name}`);
      say(`Updated ${x.name} to the joints now`);
    },
    onRenamePose: (id: string, name: string) => {
      const x = live.current.doc.poses?.find((q) => q.id === id);
      if (x && name.trim() && name !== x.name) store.edit((d) => savePose(d, { ...x, name: name.trim() }), `Rename ${x.name}`);
    },
    onDeletePose: (id: string) => {
      const x = live.current.doc.poses?.find((q) => q.id === id);
      if (!x) return;
      store.edit((d) => removePose(d, id), `Delete ${x.name}`);
      say(`Deleted ${x.name}`);
    },
  };
  // Dragging a link in the view (#173): a body in a link that hangs on a joint that moves turns or slides it. Esc puts
  // it back where the drag started.
  const [poseDrag, setPoseDrag] = useState<{ cancel: () => void } | null>(null);
  // The drag maths loads once the model has a joint, keeping it out of the first paint.
  const dragMaths = useRef<typeof import("../joint/poseDrag") | null>(null);
  const hasJoints = built.joints.length > 0;
  useEffect(() => {
    if (hasJoints && !dragMaths.current) void import("../joint/poseDrag").then((m) => (dragMaths.current = m));
  }, [hasJoints]);
  useEscape(poseDrag !== null, () => poseDrag?.cancel(), ESC.drag);
  const poseState = useRef({ joints: built.joints, parts, moves: linkMoves, pose: shownPose, livePose, raw: pose, tools: doc.tools });
  poseState.current = { joints: built.joints, parts, moves: linkMoves, pose: shownPose, livePose, raw: pose, tools: doc.tools };
  // Tool points (#176): click a point on a link to drag the arm by; the solver loads once one is wanted.
  const [toolPick, setToolPick] = useState(false);
  const ikMaths = useRef<typeof import("../joint/ikDrag") | null>(null);
  const [hasIk, setHasIk] = useState(false);
  const hasTools = !!doc.tools?.length;
  useEffect(() => {
    if ((hasTools || toolPick) && !ikMaths.current)
      void import("../joint/ikDrag").then((m) => {
        ikMaths.current = m;
        setHasIk(true);
      });
  }, [hasTools, toolPick]);
  useEscape(
    toolPick,
    () => {
      setToolPick(false);
      say("Put the tool point down");
    },
    ESC.tool,
  );
  const takePoint = useCallback(
    (hit: { body: string; point: [number, number, number] } | null) => {
      setToolPick(false);
      const { joints, parts: all, moves } = poseState.current;
      const link = hit ? all.find((p) => p.id === hit.body)?.link : undefined;
      if (!hit || !link || !joints.some((j) => j.child === link)) {
        say("Pick a point on a link that hangs on a joint", true);
        return true;
      }
      const m = moves.get(link);
      void import("../joint/ikDrag").then((ik) => {
        const home = m ? ik.homeOf(m, hit.point) : hit.point;
        const name = live.current.doc.features.find((f) => f.id === link)?.name ?? "the link";
        store.edit((d) => ik.setToolPoint(d, link, home), "Set the tool point");
        store.seal();
        say(`Set the tool point on ${name}. Drag ${name} to move the arm.`);
      });
      return true;
    },
    [store, say],
  );
  /** Starts an arm drag by a link's tool point (#176): by the pointer on the link, or by the gizmo's arrows. */
  const ikDrag = useCallback(
    <D extends { cancel(): void }>(
      link: string,
      make: (ik: typeof import("../joint/ikDrag"), problem: IkProblem, start: Pose, hooks: IkDragHooks) => D,
    ): D | null => {
      const { joints, raw, livePose: before, tools } = poseState.current;
      const tool = tools?.find((t) => t.link === link);
      const ik = ikMaths.current;
      if (!tool || !ik) return null;
      const problem = { joints, drives: drivesRef.current.drives, link, point: tool.point, locked: tool.locked };
      const finish = () => setPoseDrag(null);
      const drag = make(ik, problem, raw ?? {}, {
        show: setLivePose,
        commit: (kept, miss) => {
          finish();
          if (store.isLocked()) setLivePose(kept);
          else {
            store.edit((d) => ({ ...d, pose: Object.keys(kept).length ? kept : undefined }), "Move the arm", "pose-ik");
            store.seal();
            setLivePose(null);
          }
          if (miss >= 1) say(`Out of reach by ${Math.round(miss)} mm`);
        },
        revert: (cancelled) => {
          finish();
          setLivePose(before);
          if (cancelled) say("Put the arm back");
        },
      });
      setPoseDrag({ cancel: () => drag.cancel() });
      return drag;
    },
    [store, say],
  );
  const bodyDrag = useCallback(
    (pick: { body: string }, at: { x: number; y: number }): BodyDrag | null => {
      const { joints, parts: all, moves, pose: now, livePose: before, tools } = poseState.current;
      const link = all.find((p) => p.id === pick.body)?.link;
      if (link && tools?.some((t) => t.link === link)) {
        const view = vp.ref.current?.engine();
        return view ? ikDrag(link, (ik, problem, start, hooks) => ik.ikDrag(problem, start, view, at, hooks)) : null;
      }
      const j = link ? joints.find((x) => x.child === link && movable(x)) : undefined;
      const engine = vp.ref.current?.engine();
      const maths = dragMaths.current;
      if (!j || !engine || !maths) return null;
      const frame = posedFrames([j], moves).get(j.id) ?? j;
      const start = jointValue(j, now);
      const drag = maths.startDrag(
        { ...j, ...frame },
        { project: (p) => engine.project(p), towards: engine.towards(), ray: (p) => engine.ray(p.x, p.y) },
        at,
        start,
      );
      let value = start;
      let done = false;
      const finish = () => {
        done = true;
        setPoseDrag(null);
      };
      const cancel = () => {
        if (done) return;
        finish();
        setLivePose(before);
        say(`Put ${j.name} back`);
      };
      setPoseDrag({ cancel });
      return {
        move: (p, mods) => {
          if (done) return;
          value = drag.at(p, mods.alt);
          changePose(j.id, value);
        },
        end: () => {
          if (done) return;
          finish();
          if (value !== start) commitPose(j.id, value);
          else setLivePose(before);
        },
        cancel,
      };
    },
    [vp.ref, changePose, commitPose, say, ikDrag],
  );
  useEffect(() => {
    const eng = vp.ref.current?.engine();
    const tools = doc.tools ?? [];
    if (!posing || !tools.length) return eng?.setTools(null);
    eng?.setTools(
      tools.map((t) => {
        const m = linkMoves.get(t.link);
        return m ? mat4Apply(m, t.point) : t.point;
      }),
    );
  }, [doc.tools, linkMoves, posing, vp.ref]);
  // The move gizmo sits on the tool point of the selected link, or on the only one (#176): its arrows hold the drag to an
  // axis, its squares to a plane.
  const gizmoTool = useMemo(() => {
    const tools = doc.tools ?? [];
    const picked = parts.find((p) => selection.includes(p.id) && tools.some((t) => t.link === p.link))?.link;
    return tools.find((t) => t.link === picked) ?? (tools.length === 1 ? tools[0] : undefined);
  }, [doc.tools, parts, selection]);
  useEffect(() => {
    const eng = vp.ref.current?.engine();
    if (!eng) return;
    if (!posing || !gizmoTool || !hasIk) return eng.setPointGizmo(null);
    const m = linkMoves.get(gizmoTool.link);
    let drag: ReturnType<typeof import("../joint/ikDrag").ikGizmoDrag> | null = null;
    eng.setPointGizmo(m ? mat4Apply(m, gizmoTool.point) : gizmoTool.point, {
      start: () => (drag = ikDrag(gizmoTool.link, (ik, problem, start, hooks) => ik.ikGizmoDrag(problem, start, hooks))),
      move: (p) => drag?.move(p),
      end: () => drag?.end(),
    });
  }, [gizmoTool, linkMoves, posing, hasIk, ikDrag, vp.ref]);
  useEffect(() => {
    const moves = new Map<string, Matrix4>();
    for (const [id, m] of bodyMoves) moves.set(id, new Matrix4().fromArray(m));
    vp.ref.current?.engine()?.setPose(moves);
  }, [bodyMoves, vp.ref]);

  // Joint glyphs in the view (#172), each with its own eye in the browser (saved in looks, as a sketch's is). They ride on
  // the pose; hiding one hides its arrow, not the parts it moves.
  const browserJoints = useMemo(() => built.joints.map((j) => ({ ...j, hidden: !!doc.looks[j.id]?.hidden })), [built.joints, doc.looks]);
  // A joint picked from This part's list: drawn brighter (even with its eye shut) until the selection changes.
  const [litJoint, setLitJoint] = useState<string | null>(null);
  useEffect(() => setLitJoint(null), [selection]);
  useEffect(() => {
    const frames = poseOn ? posedFrames(built.joints, linkMoves) : null;
    vp.ref.current?.engine()?.setJoints(
      browserJoints.filter((j) => !j.hidden || j.id === litJoint).map((j) => ({ ...(frames?.get(j.id) ?? j), id: j.id })),
      litJoint,
    );
  }, [built.joints, browserJoints, vp.ref, poseOn, linkMoves, litJoint]);

  // Play (#194): turn a driving joint through its range, out and back (a wheel a whole turn), to watch the drive. It
  // poses live only, and Esc or Stop puts the pose back.
  const [playing, setPlaying] = useState<string | null>(null);
  useEscape(playing !== null, () => setPlaying(null), ESC.drag);
  useEffect(() => {
    if (!playing) return;
    const j = drivesRef.current.joints.find((x) => x.id === playing);
    if (!j) return setPlaying(null);
    const before = livePoseRef.current;
    const lo = Math.min(j.lower, j.upper);
    const hi = Math.max(j.lower, j.upper);
    const wheel = j.kind === "continuous";
    const ms = 4000;
    const t0 = performance.now();
    let frame = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      // Home, out to one end, across to the other, and home again; a wheel turns once.
      const s = Math.sin(k * 2 * Math.PI);
      const v = wheel ? k * 360 : s >= 0 ? s * hi : -s * lo;
      changePose(j.id, k >= 1 ? 0 : v);
      if (k < 1) frame = requestAnimationFrame(tick);
      else setPlaying(null);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      setLivePose(before);
    };
  }, [playing, changePose]);
  const play = useCallback(
    (id: string | null) => {
      setPlaying(id);
      if (id) say(`Playing ${drivesRef.current.joints.find((j) => j.id === id)?.name ?? "the joint"}. Esc stops.`);
    },
    [say],
  );
  const [driveDialog, setDriveDialog] = useState<{ editing?: DriveFeature; together?: boolean; lead?: string } | null>(null);
  const saveDrive = useCallback(
    (p: DriveParams) => {
      const editing = driveDialog?.editing;
      setDriveDialog(null);
      if (editing) {
        store.edit((d) => updateDrive(d, editing.id, p), `Change ${editing.name}`);
        return say(`Changed ${editing.name}`);
      }
      const id = newId("f");
      const name = addDrive(live.current.doc, p, id).features.find((f) => f.id === id)!.name;
      record((d, at) => addDrive(d, p, id, at), `Add ${name}`);
      say(p.kind === "together" ? `Added ${name}. Move any of its joints and the rest follow.` : `Added ${name}. Move either joint and the other follows.`);
    },
    [driveDialog, store, record, say],
  );

  const [patternStart, setPatternStart] = useState<PatternKind | null>(null);
  /** The step picked on the timeline (set below, once it is worked out): Pattern and Mirror start on that feature. */
  const pickedStepRef = useRef<string | null>(null);
  const pattern = usePattern({
    store,
    record,
    doc,
    selection,
    setSelection,
    parts,
    links: built.links,
    construct: built.construct,
    upTo: at,
    pickedStep: () => pickedStepRef.current,
    view: vp.ref,
    active: tool === "pattern" && !sketch.editing,
    startKind: patternStart,
    onClose: () => setTool("select"),
    say,
    measure: kernel.measure,
    onConstructHover: setConstructHover,
  });
  mirrorAcrossRef.current = pattern.mirrorAcross;
  /** Mirror (#69): the Pattern tool, starting as a mirror. */
  const mirror = useCallback(() => {
    setPatternStart("mirror");
    setTool((t) => (t === "pattern" ? t : "pattern"));
  }, []);
  useEffect(() => {
    if (tool !== "pattern") setPatternStart(null);
  }, [tool]);
  const mirrorOn = tool === "pattern" && pattern.kind === "mirror";
  // Planes, axes and points in the view: those not hidden from the browser, the origin's axes and point while the tool
  // wants one or the browser shows them, lit under the pointer or when picked in the browser.
  const shownConstruct = useMemo(
    () =>
      built.construct.flatMap((c) => {
        if (doc.looks[c.id]?.hidden) return [];
        const m = poseOn && c.component ? linkMoves.get(c.component) : undefined;
        return [m ? { ...c, geo: moveGeo(m, c.geo) } : c];
      }),
    [built.construct, doc.looks, poseOn, linkMoves],
  );
  const patternAxis =
    tool === "pattern" && pattern.feature?.kind === "circle" && !pattern.feature.axisStep && !pattern.feature.axisRef
      ? `origin:${pattern.feature.axis.toUpperCase()}`
      : null;
  const jointAxis = tool === "joint" && jointUi?.stage === "parent";
  // The construction plane a Mirror mirrors across stays lit while the tool is open.
  const mirrorStep = tool === "pattern" && pattern.feature?.kind === "mirror" ? (pattern.feature.step ?? null) : null;
  useEffect(() => {
    const eng = vp.ref.current?.engine();
    if (!eng) return;
    const shapes = shownConstruct.map((c) =>
      c.geo.what === "plane"
        ? { id: c.id, what: c.geo.what, origin: c.geo.frame.origin, x: c.geo.frame.x, normal: c.geo.frame.normal }
        : c.geo.what === "axis"
          ? { id: c.id, what: c.geo.what, origin: c.geo.origin, dir: c.geo.dir }
          : { id: c.id, what: c.geo.what, origin: c.geo.at },
    );
    // An origin axis picked in the browser lights as `origin:X`.
    const pickedAxis = axisOf(browserPicked ?? "");
    const picked = pickedAxis ? `origin:${pickedAxis}` : browserPicked;
    const lit = [constructHover, picked, construct.session?.id, revolve.axisShape, patternAxis, mirrorStep].filter((x): x is string => !!x);
    // The sketch's Dimension and Mirror tools, Revolve, a round Pattern and Joint can use an axis too, so the origin's show while
    // they want one; Revolve and Pattern keep the one they turn round. The browser's eyes keep the rest on show.
    const want = construct.active
      ? construct.slot
      : (sketch.editing && (sketch.stool === "dimension" || sketch.stool === "mirror" || sketch.pattern.pick === "dir")) ||
          revolve.pickingAxis ||
          pattern.pickingAxis ||
          jointAxis
        ? "line"
        : null;
    const keep = new Set([revolve.axisShape, patternAxis, picked, ...originShown.filter((x) => (AXES as string[]).includes(x)).map((a) => `origin:${a}`)]);
    const all = [...(want ? originShapes(want) : []), ...originShapes("line").filter((o) => keep.has(o.id))];
    const origin = [...new Map(all.map((o) => [o.id, o])).values()];
    eng.setConstruct([...shapes, ...origin], lit);
  }, [
    shownConstruct,
    constructHover,
    browserPicked,
    construct.active,
    construct.slot,
    construct.session,
    revolve.pickingAxis,
    revolve.axisShape,
    pattern.pickingAxis,
    patternAxis,
    mirrorStep,
    sketch.pattern.pick,
    jointAxis,
    originShown,
    vp.ref,
    kernel.bodies,
    sketch.editing,
    sketch.stool,
  ]);
  /** The top bar's Mirror and Pattern: each switches an open one to its kind, and closes its own. */
  const toolbarPattern = (mirroring: boolean) => {
    if (tool === "pattern" && mirrorOn === mirroring) return setTool("select");
    if (tool === "pattern" && pattern.feature) return pattern.change({ kind: mirroring ? "mirror" : "rect" });
    setPatternStart(mirroring ? "mirror" : null);
    setTool("pattern");
  };

  const place = usePlacePart({ record, view: vp.ref, select: setSelection, say });
  live.current.placing = !!place.part;

  const finish = useFinish({
    record,
    update: (fn, label) => store.edit(fn, label),
    parts,
    meshes: kernel.bodies,
    doc,
    at,
    view: vp.ref,
    tool: sketch.editing ? null : tool === "fillet" || tool === "shell" || tool === "offsetFace" ? tool : null,
    onClose: () => setTool("select"),
    say,
  });
  const finishPreview = usePreview(kernel.call, finish.preview);
  // Combine shows its result as the bodies are picked and the settings change.
  const combineRequest = useMemo<PreviewRequest | null>(() => {
    const [target, ...tools] = selection;
    if (tool !== "combine" || sketch.editing || !target || !tools.length) return null;
    const params = combineParams(target, tools, combineOp, keepTools, combineFit, doc.print);
    return { doc: addCombine(doc, params, PREVIEW_ID, at), upTo: at + 1, step: PREVIEW_ID, show: [target], dim: keepTools ? [] : tools };
  }, [tool, sketch.editing, selection, combineOp, keepTools, combineFit, doc, at]);
  const combinePreview = usePreview(kernel.call, combineRequest);
  const preview = finish.preview ? finishPreview.bodies : combineRequest ? combinePreview.bodies : (surfaceShow?.preview ?? null);
  // While sketching the model goes faint, so the sketch reads on top of it. Project needs the faces solid to pick them.
  const ghostParts = sketch.editing && sketch.stool !== "project";
  // Picking a Mirror's plane passes over the mirror's own copies, so a face under one can be picked.
  const planeGhosts = useMemo(
    () => new Set(pattern.pickingPlane && pattern.feature ? patternCopyIds(pattern.feature) : []),
    [pattern.pickingPlane, pattern.feature],
  );
  // Picking one side of a joint passes over the other side's part (it shows see-through).
  const jointGhosts = tool === "joint" ? jointUi?.ghost : undefined;
  const viewParts = useMemo(
    () => parts.map((p) => (ghostParts || p.hole || planeGhosts.has(p.id) || jointGhosts?.includes(p.id) ? { ...p, ghost: true } : p)),
    [parts, ghostParts, planeGhosts, jointGhosts],
  );
  const onCamera = vp.onCamera;
  const sketchCamera = sketch.onCamera;
  const tourCamera = useRef<() => void>(() => undefined);
  const composedCamera = useCallback(
    (c: Parameters<typeof onCamera>[0]) => {
      onCamera(c);
      sketchCamera();
      tourCamera.current();
    },
    [onCamera, sketchCamera],
  );

  const renameModel = useCallback(
    (name: string) => {
      const n = name.trim();
      if (n && n !== store.get().name) store.edit((d) => ({ ...d, name: n }), "Rename model");
    },
    [store],
  );

  const showPanel = useCallback((id: PanelId | null) => {
    // Library, Catalogue and Print are for the model: opening one leaves a drawing's sheet for the 3D view.
    if (id === "library" || id === "robot" || id === "print") setDrawing(null);
    setPanel(id);
    if (id && window.matchMedia?.(NARROW).matches) setPropsOpen(false);
  }, []);

  const doUndo = useCallback(() => {
    if (!store.canUndo()) return;
    say(`Undid ${store.undoLabel().toLowerCase()}`);
    store.undo();
  }, [store, say]);
  const doRedo = useCallback(() => {
    if (!store.canRedo()) return;
    say(`Redid ${store.redoLabel().toLowerCase()}`);
    store.redo();
  }, [store, say]);

  const add = useCallback(
    (kind: PartKind) => {
      const id = newId();
      record((d, at) => addPart(d, kind, id, at), `Add ${KIND_LABEL[kind].toLowerCase()}`);
      setSelection([id]);
      if (!window.matchMedia?.(NARROW).matches) setPanel("parts");
      say(`Added a ${KIND_LABEL[kind].toLowerCase()}`);
    },
    [record, say],
  );

  const remove = useCallback(
    (ids: string[]) => {
      const gone = live.current.parts.filter((p) => ids.includes(p.id));
      if (!gone.length) return;
      const what = gone.length === 1 ? gone[0]!.name : `${gone.length} parts`;
      record((d, at) => removeParts(d, ids, at), `Delete ${what}`);
      setSelection((s) => s.filter((id) => !ids.includes(id)));
      say(`Deleted ${what}. ${formatCombo("mod+z")} brings it back.`);
    },
    [record, say],
  );

  // Components (#171, Fusion's): the active one gets the bodies, sketches and construction made while it's active.
  // It's view state, as the marker is; a component that's gone or rolled past leaves the model active.
  const [activeComp, setActiveComp] = useState<string | null>(null);
  const workIn = activeComp && built.components.some((c) => c.id === activeComp) ? activeComp : null;
  // As in Fusion, while a component is active the bodies outside it fade, so you can see where new steps go. The
  // model's row makes the whole model active and brings them back.
  const faded = useMemo(() => fadedOutside(workIn, built.components, parts), [workIn, built.components, parts]);
  // The timeline shows only the active component's steps, until "Show every step" for that component.
  const [allStepsFor, setAllStepsFor] = useState<string | null>(null);
  // Worked out in a chunk of its own, so first paint doesn't carry it; until it lands, every step shows. These read
  // the model's own document, which board work under the schematic or PCB view leaves alone.
  const [compSteps, setCompSteps] = useState<{ id: string; ids: string[] } | null>(null);
  useEffect(() => {
    if (!workIn) return;
    let live = true;
    void import("../state/componentSteps").then((m) => {
      if (live) setCompSteps({ id: workIn, ids: m.componentSteps(modelDoc, workIn) });
    });
    return () => {
      live = false;
    };
  }, [modelDoc, workIn]);
  const workInName = workIn ? (built.components.find((c) => c.id === workIn)?.name ?? "") : "";
  // As Fusion's timeline: a mark over each step of the picked bodies, and a bar in each step's component colour. Worked
  // out in the same lazy chunk; a model with no components and nothing picked never loads it.
  const hasComps = built.components.length > 0;
  const [bands, setBands] = useState<Map<string, { name: string; colour: string }> | undefined>(undefined);
  useEffect(() => {
    if (!hasComps) {
      setBands(undefined);
      return;
    }
    let live = true;
    void Promise.all([import("../state/componentSteps"), import("../viewport/cycleHue")]).then(([m, hue]) => {
      if (!live) return;
      const { of, cycle, names } = m.stepComponents(modelDoc);
      setBands(new Map([...of].map(([f, c]) => [f, { name: names.get(c) ?? "", colour: hue.cycleCss(cycle.indexOf(c)) }])));
    });
    return () => {
      live = false;
    };
  }, [modelDoc, hasComps]);
  const pickedBodies = useMemo(() => selection.filter((id) => parts.some((p) => p.id === id)).join("\n"), [selection, parts]);
  const [marked, setMarked] = useState<Set<string> | undefined>(undefined);
  useEffect(() => {
    if (!pickedBodies) {
      setMarked(undefined);
      return;
    }
    let live = true;
    void import("../state/componentSteps").then((m) => {
      if (live) setMarked(new Set(m.bodySteps(modelDoc, pickedBodies.split("\n"))));
    });
    return () => {
      live = false;
    };
  }, [modelDoc, pickedBodies]);

  // A sketch on a face goes with the body it sits on, so a joint that turns the body carries the sketch too.
  const linkOf = useRef(new Map<string, string | null>());
  linkOf.current = new Map(parts.map((p) => [p.id, p.link ?? null]));
  useEffect(() => {
    store.setStamp((before, after) => stampComponent(before, after, workIn, (body) => linkOf.current.get(body)));
    return () => store.setStamp(null);
  }, [store, workIn]);
  const activate = useCallback(
    (id: string | null) => {
      setActiveComp(id);
      const c = live.current.doc.features.find((f) => f.id === id);
      say(c ? `${c.name} is active. What you make now goes into it.` : "The model is active.");
    },
    [say],
  );
  // Drag into a component (#334): bodies, sketches, construction and components, by id. One undo step.
  const moveIn = useCallback(
    (ids: string[], to: string | null) => {
      if (!ids.length) return;
      const d = live.current.doc;
      const name = (id: string | null) =>
        id === null ? d.name : (live.current.parts.find((x) => x.id === id)?.name ?? d.features.find((f) => f.id === id)?.name ?? "it");
      const what = ids.length === 1 ? name(ids[0]!) : `${ids.length} items`;
      store.edit((x) => moveInto(x, ids, to), `Move ${what} ${to === null ? "to" : "into"} ${name(to)}`);
    },
    [store],
  );
  // New component: of the selected bodies, kept as separate bodies, or an empty one to work in, which becomes active.
  // Either sits inside the active component.
  const makeLink = useCallback(
    (ids: string[]) => {
      const id = newId("f");
      const parent = workIn ?? undefined;
      const name = makeComponent(live.current.doc, ids, id, undefined, parent).features.find((f) => f.id === id)!.name;
      record((d, at) => makeComponent(d, ids, id, at, parent), `Make ${name}`);
      if (!ids.length) return activate(id);
      say(`Made ${name} of ${ids.length === 1 ? "1 body" : `${ids.length} bodies`}. They stay separate bodies.`);
    },
    [record, say, workIn, activate],
  );
  // Insert a file: STL, STEP or 3MF files from your computer, each a component of the open model, inside the active one.
  const insertFiles = useCallback(
    (list: File[]) => {
      const ok = list.filter((f) => canImport(f.name));
      if (ok.length < list.length) say("Insert takes .stl, .step, .3mf and Fusion .f3d files. To insert a .bcad model, use Insert model.", true);
      if (!ok.length) return;
      void importFiles(ok, undefined, {
        call: kernel.call,
        record,
        say,
        select: setSelection,
        component: { parent: workIn ?? undefined },
        progress: imports.setProgress,
        ready: imports.ready,
      });
    },
    [kernel.call, record, say, workIn, imports.setProgress, imports.ready],
  );
  // Rigid group (Fusion's): the picked bodies' components, and loose bodies, lock together and move as one.
  const makeRigid = useCallback(
    (ids: string[]) => {
      void import("@bettercad/kernel/rigid").then(({ addRigid }) => {
        const id = newId("f");
        const f = addRigid(live.current.doc, ids, id).features.find((x) => x.id === id);
        if (!f || f.type !== "rigid" || f.links.length + f.parts.length < 2)
          return say("Pick parts in two or more components, or loose bodies, to lock together", true);
        record((d, at) => addRigid(d, ids, id, at), `Make ${f.name}`);
        say(`Made ${f.name}: moving any of its parts moves them all`);
      });
    },
    [record, say],
  );
  const selectLink = useCallback(
    (ids: string[]) => {
      const part = live.current.parts.find((p) => ids.includes(p.id) && p.link);
      if (!part) return say("That body isn't in a component", true);
      setSelection(live.current.parts.filter((p) => p.link === part.link).map((p) => p.id));
    },
    [say],
  );

  // Move and Turn offer the whole component of the one part picked, so it goes as one, parts kept in place.
  const wholeLink = selection.length === 1 ? parts.find((p) => p.id === selection[0])?.link : undefined;
  const wholeName =
    wholeLink && parts.some((p) => p.link === wholeLink && p.id !== selection[0]) ? modelDoc.features.find((f) => f.id === wholeLink)?.name : undefined;
  const wholeComponent = useMemo(() => (wholeName ? { name: wholeName, pick: () => selectLink(selection) } : null), [wholeName, selectLink, selection]);

  const duplicate = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      const copies = ids.map(() => newId());
      record((d, at) => duplicateParts(d, ids, copies, at), ids.length === 1 ? "Duplicate" : `Duplicate ${ids.length} parts`);
      setSelection(copies);
    },
    [record],
  );

  const toggle = useCallback(
    (ids: string[], what: Exclude<RowToggle, "active">) => {
      const chosen = live.current.parts.filter((p) => ids.includes(p.id));
      if (!chosen.length) return;
      const on = !chosen.every((p) => !!p[what]);
      const verb = { hidden: on ? "Hide" : "Show", ghost: on ? "Ghost" : "Unghost", highlight: on ? "Highlight" : "Clear highlight on" }[what];
      store.edit((d) => setLook(d, ids, () => ({ [what]: on })), `${verb} ${chosen.length === 1 ? chosen[0]!.name : `${chosen.length} parts`}`);
    },
    [store],
  );

  /** The browser's folder eyes and sketch eyes: hide or show many at once, as one undo step. */
  const setHidden = useCallback(
    (ids: string[], hidden: boolean, what: "parts" | "sketches", name?: string) => {
      if (!ids.length) return;
      const one =
        name ?? (ids.length === 1 ? (live.current.parts.find((p) => p.id === ids[0])?.name ?? store.get().features.find((f) => f.id === ids[0])?.name) : null);
      store.edit((d) => setLook(d, ids, () => ({ hidden })), `${hidden ? "Hide" : "Show"} ${one ?? `${ids.length} ${what}`}`);
    },
    [store],
  );

  /** Hide others (keep: what stays shown, `name` names the step) or Unhide all (null): bodies only, one undo step.
   *  Sketches and construction planes keep their own eyes, so one you hid stays hidden. With `ghost`, Show others as
   *  references (this one solid) or Clear references, as a body's ghost: see-through and left out of picking. */
  const isolate = (keep: string[] | null, name?: string, what: "hidden" | "ghost" = "hidden", ids = parts.map((p) => p.id), on?: boolean) => {
    const looks = live.current.doc.looks;
    const want = (id: string) => on ?? (!!keep && !keep.includes(id));
    const change = ids.filter((id) => !!looks[id]?.[what] !== want(id));
    if (!change.length) return;
    const who = name ?? (keep?.length === 1 ? (parts.find((p) => p.id === keep[0])?.name ?? "1 item") : `${keep?.length} items`);
    store.edit(
      (d) => setLook(d, change, (id) => ({ [what]: want(id) })),
      what === "hidden"
        ? keep
          ? `Hide all but ${who}`
          : "Unhide all"
        : on !== undefined
          ? `${on ? "Show" : "Stop showing"} ${who} as a reference`
          : keep
            ? `Show all but ${who} as references`
            : "Clear references",
    );
  };
  const anyHidden = parts.some((x) => x.hidden);
  const boardBits = componentBodies(doc, parts);
  const bare = boardBits.length > 0 && boardBits.every((id) => doc.looks[id]?.hidden);
  /** A component's ghost (`keep`: its bodies) and its right-click reference entries (`keep`: what it holds). */
  const ghostBodies = (ids: string[], on: boolean, name?: string) => isolate(ids, name, "ghost", ids, on);
  const referenceEntries = (keep: string[], name?: string): MenuEntry[] => {
    const mine = parts.filter((p) => keep.includes(p.id)).map((p) => p.id);
    const all = mine.length > 0 && mine.every((id) => doc.looks[id]?.ghost);
    return [
      {
        id: "ghost",
        label: all ? "Stop showing as a reference" : "Show as a reference",
        icon: "ghost",
        disabled: !mine.length,
        onSelect: () => ghostBodies(mine, !all, name),
      },
      {
        id: "ghost-others",
        label: "Show others as references",
        icon: "ghost",
        disabled: mine.length === parts.length,
        onSelect: () => isolate(keep, name, "ghost"),
      },
      {
        id: "clear-ghosts",
        label: "Clear references",
        icon: "ghost",
        disabled: !parts.some((p) => doc.looks[p.id]?.ghost),
        onSelect: () => isolate(null, name, "ghost"),
      },
    ];
  };
  const isolateEntries = (keep: string[], name?: string): MenuEntry[] => [
    { id: "hide-others", label: "Hide others", icon: "eyeOff", onSelect: () => isolate(keep, name) },
    { id: "unhide-all", label: "Unhide all", icon: "eye", disabled: !anyHidden, onSelect: () => isolate(null) },
  ];

  const rename = useCallback(
    (id: string, name: string) => {
      const p = live.current.parts.find((x) => x.id === id);
      const clean = name.trim();
      if (!p || !clean || clean === p.name) return;
      store.edit((d) => setLook(d, [id], () => ({ name: clean })), `Rename ${p.name}`);
    },
    [store],
  );

  /** Group (Tinkercad): the selected solids joined and the holes cut, as one step. */
  const group = useCallback(
    (ids: string[]) => {
      const params = groupParams(live.current.parts, ids, live.current.doc.print);
      if (typeof params === "string") return say(params, true);
      const id = newId("f");
      record((d, at) => addCombine(d, params, id, at), "Group");
      setSelection([params.target]);
      say(`Grouped ${ids.length} bodies. ${formatCombo("shift+mod+g")} ungroups them.`);
    },
    [record, say],
  );

  const ungroup = useCallback(
    (ids: string[]) => {
      const d = store.get();
      const f = ids.map((id) => groupOf(d, id, live.current.at)).find(Boolean);
      if (!f) return say("Select a group to ungroup it", true);
      const i = d.features.indexOf(f);
      store.edit((x) => removeFeature(x, f.id), `Ungroup ${f.name}`);
      const m = live.current.marker;
      if (m !== null && i < m) setMarker(m - 1);
      setSelection([f.target, ...f.tools.map((t) => t.id)]);
      say(`Ungrouped ${f.name}`);
    },
    [store, say],
  );

  /** Combine (Fusion): the first picked body keeps, the others join, cut or intersect it. */
  const combine = useCallback(
    (ids: string[], op: CombineOp, keep: boolean, fit: FitChoice = NO_FIT) => {
      const [target, ...tools] = ids;
      if (!target || !tools.length) return say("Select the body to keep, then the bodies to combine with it", true);
      const params = combineParams(target, tools, op, keep, fit, live.current.doc.print);
      record((d, at) => addCombine(d, params, newId("f"), at), "Combine");
      setSelection([target]);
      setTool("select");
      say(`Combined ${tools.length === 1 ? "1 body" : `${tools.length} bodies`}`);
    },
    [record, say],
  );

  const toggleHole = useCallback(
    (ids: string[]) => {
      const chosen = live.current.parts.filter((p) => ids.includes(p.id));
      if (!chosen.length) return;
      const on = !chosen.every((p) => p.hole);
      store.edit((d) => setLook(d, ids, () => ({ hole: on })), on ? "Make a hole" : "Make solid");
      say(on ? `${chosen.length === 1 ? chosen[0]!.name : `${chosen.length} parts`} will cut when grouped` : "Made solid");
    },
    [store, say],
  );

  const referenceInput = useRef<HTMLInputElement>(null);
  const insertInput = useRef<HTMLInputElement>(null);
  /** Reference bodies (#185): shown to design around, never printed or exported. */
  const toggleReference = useCallback(
    (ids: string[]) => {
      const chosen = live.current.parts.filter((p) => ids.includes(p.id));
      if (!chosen.length) return;
      const on = !chosen.every((p) => p.reference);
      store.edit((d) => setLook(d, ids, () => ({ reference: on })), on ? "Make a reference" : "Make printable");
      const who = chosen.length === 1 ? chosen[0]!.name : `${chosen.length} parts`;
      say(on ? `${who} won't print or export` : `${who} will print`);
    },
    [store, say],
  );

  /** The Gear step that made a body, if one did. */
  const gearOf = (id: string) => live.current.doc.features.find((f): f is GearFeature => f.type === "gear" && f.body.id === id);

  const isSpur = (id: string) => (gearOf(id)?.form ?? "spur") === "spur" && !!gearOf(id);

  /** Add mating gear (#192): a gear beside the picked one, meshed, with the bar open to set its teeth. */
  const mateGear = useCallback(
    (id: string) => {
      const a = gearOf(id);
      if (!a || (a.form ?? "spur") !== "spur") return say("Pick a spur gear", true);
      const fid = newId("f");
      record((d, at) => addMatingGear(d, a.id, a.gear.teeth, 0, fid, newId(), at), "Add mating gear", gearKey(fid));
      setTool("gear");
      setGearEdit({ id: fid, isNew: true });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [record, say],
  );

  /** Add rack (#193): a rack meshed under the picked gear, with the bar open on it. */
  const addRackTo = useCallback(
    (id: string) => {
      const a = gearOf(id);
      if (!a || (a.form ?? "spur") !== "spur") return say("Pick a spur gear", true);
      const fid = newId("f");
      record((d, at) => addRack(d, a.id, -90, fid, newId(), at), "Add rack", gearKey(fid));
      setTool("gear");
      setGearEdit({ id: fid, isNew: true });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [record, say],
  );

  /** Fit a belt (#193): the nearest stock GT2 belt round two picked pulleys, the later one moved to suit. */
  const beltPicked = useCallback(
    (ids: string[]) => {
      const [a, b] = ids.map(gearOf);
      if (a?.form !== "gt2" || b?.form !== "gt2") return say("Pick two GT2 pulleys", true);
      const r = fitBelt(live.current.doc, a.id, b.id);
      if (r.error) return say(r.error, true);
      record((d) => fitBelt(d, a.id, b.id).doc, "Fit a belt");
      const need = r.needed ? ` (they needed ${Math.round(r.needed * 10) / 10} mm where they were)` : "";
      say(`Fitted a ${r.length} mm GT2 belt, ${r.length! / 2} teeth${need}. Edit the pulley to pick another.`);
    },
    [record, say],
  );

  /** Mesh gears (#192): the later of two picked gears moves beside the earlier one. */
  const meshPicked = useCallback(
    (ids: string[]) => {
      const [a, b] = ids.map(gearOf);
      if (!a || !b) return say("Pick two gears", true);
      const r = meshGears(live.current.doc, a.id, b.id);
      if (r.error) return say(r.error, true);
      record((d) => meshGears(d, a.id, b.id).doc, "Mesh gears");
      const [small, big] = a.gear.teeth <= b.gear.teeth ? [a, b] : [b, a];
      say(`Meshed ${small.name} with ${big.name}: ${ratioText(big.gear.teeth, small.gear.teeth)}`);
    },
    [record, say],
  );

  /** Cut pocket (#188): the catalogue part's pocket and holes, cut into the body just under it. */
  const pocket = useCallback(
    (id: string) => {
      const part = live.current.parts.find((p) => p.id === id);
      const step = live.current.doc.features.find((f) => f.type === "insert" && f.part.id === id);
      if (!part?.catalogue || !step || step.type !== "insert") return say("Pick a part from the catalogue", true);
      const f = partFrame(step.position, step.rotation);
      const under = f.origin.map((v, i) => v - f.normal[i]! * 0.5);
      const inBox = (b: { min: number[]; max: number[] }) => under.every((v, i) => v >= b.min[i]! - 1e-6 && v <= b.max[i]! + 1e-6);
      const target = live.current.parts.find(
        (p) => p.id !== id && !p.hidden && !p.hole && !p.reference && inBox(measuresRef.current.get(p.id)?.bbox ?? { min: [1, 1, 1], max: [0, 0, 0] }),
      );
      if (!target) return say(`Put the ${part.catalogue.name} on a body first`, true);
      const r = cutPocket(live.current.doc, id, { target: target.id });
      if (r.error) return say(r.error, true);
      record((d, at) => cutPocket(d, id, { target: target.id }, at).doc, "Cut pocket");
      say(`Cut the ${part.catalogue.name}'s pocket into ${target.name}. Edit its steps on the timeline.`);
    },
    [record, say],
  );

  /** Connector opening (#652): a clearance hole through the wall in front of a part on the board. */
  const bodiesNow = useRef(kernel.bodies);
  bodiesNow.current = kernel.bodies;
  const opening = useCallback(
    (id: string) =>
      void import("../electronics/board3d").then((m) => {
        const r = m.connectorOpening(live.current.doc, live.current.parts, bodiesNow.current, id);
        if (r.error) return say(r.say, true);
        const step = newId("f");
        record((d, at) => m.connectorOpening(d, live.current.parts, bodiesNow.current, id, at, step).doc, r.label);
        say(r.say);
      }),
    [record, say],
  );

  /** Extrude or Revolve from the Surface tab: the same tool, making a surface. */
  const armSurface = useCallback((id: "extrude" | "revolve" | "sweep" | "loft") => {
    setDrawing(null);
    showView(null);
    setAsSurface(true);
    setTool(id);
  }, []);
  const armTool = useCallback((id: ToolId) => {
    // A modelling tool picked from the compact bar leaves a drawing's sheet for the model.
    setDrawing(null);
    showView(null);
    setTool((t) => (t === id && id !== "select" ? "select" : id));
  }, []);

  // The render film strip hears about saves, to render again the shots that follow them.
  const stripSaved = useRef<(d: ModelDoc) => void>(() => {});
  // What a rendered thumbnail draws: the shown bodies, read when a save finishes.
  const thumbBodies = useRef<() => RenderBody[]>(() => []);
  thumbBodies.current = toRender;
  const files = useFiles({
    brand: jigsaw ? "Jigsaw" : undefined,
    store,
    doc,
    view: vp.ref,
    say,
    onImport: (list, at) =>
      importFiles(list, at, {
        call: kernel.call,
        record,
        say,
        select: setSelection,
        progress: imports.setProgress,
        ready: imports.ready,
        doc: () => store.get(),
      }),
    renderBodies: () => thumbBodies.current(),
    onSaved: (saved) => stripSaved.current(saved),
    onSwitched: () => {
      setMarker(null);
      setSelection([]);
      setActiveFeature(null);
    },
  });
  const { save, saveAs, open, newModel } = files;
  // Build steps: a picture per step and a Markdown guide, in a .zip. Loads on first use.
  const exportBuildSteps = () =>
    void import("../steps/exportSteps").then((m) => m.saveSteps({ doc: live.current.doc, upTo: live.current.at, call: kernel.call, files: files.store, say }));

  // Accounts (#88, #90): open "#/edit/<id>" once we know who is signed in.
  const { api, account, ready: accountReady, available: accountsOn, setAccount } = useAccount();

  // The render film strip: shots kept with the model, rendered in the background in this browser. Its controller
  // loads with the first shot, or when the Render view opens.
  const [strip, setStrip] = useState<StripController | null>(null);
  const stripLoading = useRef(false);
  const stripDeps = useRef<StripDeps | null>(null);
  stripDeps.current = {
    api,
    cloudModel: files.shared || !account ? null : (files.cloud?.modelId ?? null),
    doc,
    bodies: () => thumbBodies.current(),
    edit: (change, label) => store.edit(change, label),
    say,
    saveFiles: (f) => files.store.saveFiles(f),
    newId,
  };
  const shots = useMemo(() => doc.renders ?? [], [doc.renders]);
  useEffect(() => {
    if (strip || stripLoading.current || (!render && !shots.length)) return;
    stripLoading.current = true;
    void import("../render/strip").then((m) => setStrip(new m.StripController(() => stripDeps.current!)));
  }, [strip, render, shots.length]);
  useEffect(() => () => strip?.dispose(), [strip]);
  // A video render runs with the strip's jobs, so it keeps going when you leave the Render view: the view shows it
  // whenever it is open, and Stop reaches it.
  useEffect(() => {
    if (!strip || !render) return;
    const jobs = strip.jobs;
    const show = () => {
      const video = jobs.get().video ?? null;
      if (render.get().filming !== video) render.set({ filming: video });
    };
    show();
    render.stopVideo = () => jobs.stopVideo();
    const off = jobs.subscribe(show);
    return () => {
      off();
      render.stopVideo = null;
    };
  }, [strip, render]);
  // Each model's pictures, from this browser or the account; in the Render view, shots never rendered start now.
  const shotIds = shots.map((s) => s.id).join(" ");
  useEffect(() => {
    if (strip && shots.length) void strip.load(shots, !!render && !files.shared);
    // Shots are read when the list of ids changes, not on each edit of one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strip, shotIds, !!render, files.cloud?.modelId]);
  stripSaved.current = (saved) => strip?.saved(saved);
  const openCloud = useRef(files.openCloud);
  openCloud.current = files.openCloud;
  useEffect(() => {
    if (!model || !accountReady) return;
    if (!account) {
      if (accountsOn) go(`#/signin?next=${encodeURIComponent(`#/edit/${model}`)}`);
      else say("Accounts can't be reached here, so that model can't open", true);
      return;
    }
    openCloud.current(model);
  }, [model, accountReady, account, accountsOn, say]);
  // A share link opens read-only; leaving it goes back to a fresh model.
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => {
    if (!share) {
      setInactive(false);
      if (filesRef.current.shared) filesRef.current.leaveShared();
      return;
    }
    filesRef.current.openShared(share, !!inspect).then(
      () => setInactive(false),
      () => setInactive(true),
    );
  }, [share, inspect]);
  // The first-run tour (#98).
  const tour = useTour({
    doc,
    store,
    view: vp.ref,
    sketching: sketch.editing,
    enabled: active && !share,
    armTool,
    openExport: () => setExportOpen(true),
    openSample: (id) => filesRef.current.openSample(id),
    // The welcome card offers the tour ("Make your first part") instead of starting it on its own.
    autoStart: welcomeOff(),
  });
  tourCamera.current = tour.onCamera;
  // "#/sample/<id>": the library's and the tour's sample links.
  useEffect(() => {
    if (sample) filesRef.current.openSample(sample);
  }, [sample]);
  useEffect(() => {
    if (robot) filesRef.current.openSent();
  }, [robot]);
  const signOut = useCallback(() => {
    const run = async () => {
      await api.signOut().catch(() => undefined);
      setAccount(null);
      say("Signed out");
    };
    if (files.cloud) files.confirmThen(run);
    else void run();
  }, [api, setAccount, say, files]);
  // Installing the app, and .bcad files it is asked to open (#95).
  const installable = useInstallable();
  const installApp = useCallback(() => {
    void install().then((done) => done && say("Installed BetterCad. Open it from your apps."));
  }, [say]);
  const openLaunched = useCallback(
    (handle: FileHandle) =>
      void handle.getFile().then(
        (file) => filesRef.current.show({ name: handle.name, file, handle }),
        () => say("That file didn't open.", true),
      ),
    [say],
  );
  useLaunchFiles(openLaunched);
  // The empty editor's welcome (#99): only on a model with no steps, never on a share link or while picking a plane.
  const emptyState =
    doc.features.length === 0 &&
    !share &&
    !files.shared &&
    !files.viewing &&
    tool !== "sketch" &&
    tool !== "gear" &&
    tool !== "canvas" &&
    tool !== "coil" &&
    !doc.canvases?.length &&
    !sketch.editing;
  const dropZone = useDrop({ view: vp.ref, openFiles: files.openFiles });
  // The welcome card: each time BetterCad opens on an empty model, but not while a saved model or sample link loads.
  const [fromLink, setFromLink] = useState(!!model || !!sample || !!robot);
  useEffect(() => {
    if (doc.features.length) setFromLink(false);
  }, [doc.features.length]);
  // Jigsaw's 3D stage puts the board in the model on the way there, unless the model is someone's share.
  const stageBoard = {
    inModel: doc.features.some((f) => f.type === "board"),
    onAddBoard: files.shared ? undefined : () => store.edit((d) => addBoard(d), "Add the board to the model"),
  };
  const welcome = useWelcome(active && emptyState && !fromLink && !frame && !eview && !render && !jigsaw, doc.features.length > 0);
  // Ask AI opened from the top bar or Ctrl+I puts the welcome card away, as picking anything on it does.
  const closeWelcome = welcome.close;
  const welcomeOpen = welcome.open;
  // A put-away card (its conversation kept) doesn't count, or Help → Welcome could never open again.
  const aiOnScreen = !!ai && aiShown;
  useEffect(() => {
    if (aiOnScreen && welcomeOpen) closeWelcome();
  }, [aiOnScreen, welcomeOpen, closeWelcome]);
  const showWelcome = welcome.show;
  // Tips wait for the tour, the What's new card and the welcome card.
  const tips = useTips(active && !share && tour.card === null && !whatsNew.card && !welcome.open && !eview && !jigsaw);
  const showTips = tips.show;
  // The alpha notice waits for the What's new card, which sits in the same corner. The welcome card says it in its foot.
  const stage = useStageNotice(!whatsNew.card && !welcome.open);

  // ---- timeline
  const selectFeature = useCallback((f: Feature) => {
    setActiveFeature(f.id);
    const here = new Set(live.current.parts.map((p) => p.id));
    const sel = featureParts(f).filter((id) => here.has(id));
    setSelection(sel);
    return sel;
  }, []);
  /**
   * The step picked on the timeline, with the selection it made. It stays picked until anything else changes the
   * selection, so Delete then deletes the step itself instead of recording a new "delete" step for its parts.
   */
  const [picked, setPicked] = useState<{ ids: string[]; sel: string[] } | null>(null);
  const pickStep = useCallback(
    (f: Feature) => {
      setPicked({ ids: [f.id], sel: selectFeature(f) });
    },
    [selectFeature],
  );
  /** Several steps picked on the timeline (Ctrl/Cmd or Shift-click): their bodies are selected together. */
  const pickSteps = useCallback((ids: string[], clicked: Feature) => {
    const here = new Set(live.current.parts.map((p) => p.id));
    const fs = store.get().features.filter((f) => ids.includes(f.id));
    const sel = [...new Set(fs.flatMap((f) => featureParts(f).filter((id) => here.has(id))))];
    setActiveFeature(clicked.id);
    setSelection(sel);
    setPicked(fs.length ? { ids: fs.map((f) => f.id), sel } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads refs and setters only
  }, []);
  const pickedSteps = picked && picked.sel === selection ? picked.ids.filter((id) => doc.features.some((f) => f.id === id)) : [];
  const pickedStep = pickedSteps.length === 1 ? pickedSteps[0]! : null;
  pickedStepRef.current = pickedStep;
  /** A step being changed: its tool is open for it. Sketches use sketch.editingId instead. */
  const [editingStep, setEditingStep] = useState<string | null>(null);
  // Editing the model leaves a drawing's sheet for the 3D view, the way Esc or another tab does: double-clicking a sketch
  // or a step (browser or timeline), Edit sketch, Sketch on, re-picking a fillet or opening a step's tool.
  const editingModel = sketch.editing || editingStep !== null || tool !== "select" || driveDialog !== null;
  useEffect(() => {
    if (editingModel) {
      setDrawing(null);
      showView(null);
    }
  }, [editingModel]);
  const renameFeature = useCallback(
    (id: string, name: string) => {
      const f = store.get().features.find((x) => x.id === id);
      const clean = name.trim();
      if (!f || !clean || clean === f.name) return;
      store.edit((d) => updateFeature(d, id, { name: clean }), `Rename ${f.name}`);
    },
    [store],
  );
  const suppressFeature = useCallback(
    (id: string) => {
      const f = store.get().features.find((x) => x.id === id);
      if (!f) return;
      store.edit((d) => updateFeature(d, id, { suppressed: !f.suppressed }), `${f.suppressed ? "Unsuppress" : "Suppress"} ${f.name}`);
      say(f.suppressed ? `${f.name} is built again` : `${f.name} is suppressed: it stays on the timeline but is not built`);
    },
    [store, say],
  );
  /** A delete that would leave other steps without what they need: asks first, non-modally. */
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const deleteNow = useCallback(
    (id: string, withDependents: boolean) => {
      const d0 = store.get();
      const f = d0.features.find((x) => x.id === id);
      if (!f) return;
      setPendingDelete(null);
      // An inserted model (#480) takes its joints with it, and gives back what was made inside it.
      if (f.type === "model") return removeModel(id, withDependents);
      const gone = withDependents ? [id, ...dependents(d0, id).map((x) => x.id)] : [id];
      const m = live.current.marker;
      const before = m === null ? 0 : d0.features.slice(0, m).filter((x) => gone.includes(x.id)).length;
      store.edit((d) => (withDependents ? removeWithDependents(d, id) : removeFeature(d, id)), `Delete ${f.name}`);
      if (m !== null && before) setMarker(m - before);
      say(`Deleted ${gone.length === 1 ? f.name : `${f.name} and ${gone.length - 1} more`}. ${formatCombo("mod+z")} brings it back.`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- removeModel only reads refs and setters
    [store, say],
  );
  /** Remove an inserted model (#480); with `all` unset it asks first when other steps use its bodies. */
  const removeModel = (id: string, all?: boolean) =>
    void import("../insert/removeModel").then((m) =>
      m.removeModel({ store, id, all, ask: setPendingDelete, marker: live.current.marker, setMarker, setSelection, say }),
    );
  /** The inserted model a body came in with, if any. */
  const modelOf = (partId: string) => doc.features.find((f) => f.type === "model" && partId.startsWith(`${f.id}/`));
  /** Deleting the last step just deletes it. Anything earlier asks first, since the steps after it rebuild. */
  const deleteFeature = useCallback(
    (id: string) => {
      const d = store.get();
      const i = d.features.findIndex((f) => f.id === id);
      if (i < 0) return;
      if (i < d.features.length - 1) setPendingDelete(id);
      else deleteNow(id, false);
    },
    [store, deleteNow],
  );
  /** Several steps to delete at once, asked about first: those picked on the timeline, or everything after a step. */
  const [pendingSteps, setPendingSteps] = useState<{ ids: string[]; after?: string } | null>(null);
  const deleteSteps = useCallback(
    (ids: string[], after?: string) => {
      if (ids.length === 1 && !after) return deleteFeature(ids[0]!);
      if (ids.length) setPendingSteps({ ids, after });
    },
    [deleteFeature],
  );
  const deleteStepsNow = (ids: string[], all: boolean) =>
    void import("@bettercad/kernel/insert-model").then(({ removeSteps }) => {
      setPendingSteps(null);
      const d0 = store.get();
      const d1 = removeSteps(d0, ids, all);
      const left = new Set(d1.features.map((f) => f.id));
      const gone = d0.features.filter((f) => !left.has(f.id)).length;
      if (!gone) return;
      const m = live.current.marker;
      const before = m === null ? 0 : d0.features.slice(0, m).filter((f) => !left.has(f.id)).length;
      store.edit(() => d1, `Delete ${gone} steps`);
      if (m !== null && before) setMarker(m - before);
      setPicked(null);
      say(`Deleted ${gone} ${gone === 1 ? "step" : "steps"}. ${formatCombo("mod+z")} brings them back.`);
    });
  /** After a reorder that may break later steps: what to say on the timeline, until the model changes again. */
  const [moveNote, setMoveNote] = useState<MoveNote | null>(null);
  const kernelReorder = kernel.call;
  /**
   * Moves a step on the timeline (or in History). The kernel finds moved fillets' and shells' edges and faces again on
   * the shape now in front of them, by place; only steps whose picks it can't find get a warning.
   */
  const moveFeature = useCallback(
    (id: string, beforeId: string | null) => {
      const d = store.get();
      const f = d.features.find((x) => x.id === id);
      if (!f) return;
      const why = moveProblem(d, id, beforeId);
      if (why) return say(`${why}, so it can't go there`, true);
      const apply = (next: ModelDoc, warn: string | null) => {
        if (store.get() !== d) return say(`The model changed before ${f.name} could move. Try again.`, true);
        if (next === d) return;
        store.edit(() => next, `Move ${f.name} on the timeline`);
        setMoveNote({ doc: store.get(), text: warn ?? "", failedBefore: new Set(failedRef.current.keys()) });
        say(`Moved ${f.name}. ${formatCombo("mod+z")} puts it back.`);
      };
      const plain = () => apply(reorderFeature(d, id, beforeId), moveWarning(d, id, beforeId));
      const call = kernelReorder("reorder", { doc: d, id, beforeId });
      if (!call) return plain();
      call.then((r) => apply(r.doc, lostText(r.lost)), plain);
    },
    [store, say, kernelReorder],
  );

  // Esc backs out one layer at a time: the narrow sheets, then the tool, then the selection. Menus and dialogs sit above.
  useEscape(tool !== "select", () => setTool("select"), ESC.tool);
  useEscape(render !== null, () => closeRender(), ESC.tool);
  useEscape(drawing !== null, () => setDrawing(null), ESC.tool);
  useEscape(narrow && (panel !== null || propsOpen), () => (propsOpen ? setPropsOpen(false) : setPanel(null)), ESC.panel);
  // On a wide screen the Library, Parameters, Print, History and Settings give way to the browser again.
  useEscape(!narrow && panel !== null && panel !== "parts", () => setPanel("parts"), ESC.panel);
  useEscape(
    selection.length > 0 || vp.elements.length > 0 || pickedStep !== null,
    () => {
      setSelection([]);
      setPicked(null);
      vp.clearElements();
    },
    ESC.selection,
  );

  const handlers = useRef({
    homeJoints: () => {},
    togglePanel: (_id: PanelId) => {},
    armToolPoint: () => {},
    clearToolPoints: () => {},
    checkClashes: () => {},
    sweepJoints: () => {},
    savePose: () => {},
    openExport: () => {},
    exportSteps: () => {},
    recognise: () => {},
    sendSteps: () => {},
    openRender: () => {},
    drawing: (
      _act: "new" | "settings" | "finish" | "fit" | "autoMarks" | "arrange" | "partsList" | "balloons" | "everyPart" | "fromSketches" | DrawingTool,
    ) => {},
    startTour: () => {},
    printCheck: (_c: PrintCheck) => {},
    toggleProps: () => {},
    saveCloud: () => {},
    newModel,
    open,
    save,
    saveAs,
    doUndo,
    doRedo,
    duplicate,
    toggle,
    remove,
    armTool,
    armSurface: (_k: "extrude" | "revolve" | "sweep" | "loft") => {},
    startConstruct: (_k: ConstructKind) => {},
    mirror: () => {},
    add,
    showPanel,
    setParamsOpen,
    setSettingsOpen,
    setTheme,
    say,
    moveMarker,
    setTimelineShown,
    timelineShown,
    group,
    ungroup,
    toggleHole,
    toggleReference,
    importReference: () => {},
    insertFile: () => {},
    pocket: (_id: string) => {},
    opening: (_id: string) => {},
    mateGear: (_id: string) => {},
    addRack: (_id: string) => {},
    fitBelt: (_ids: string[]) => {},
    meshGears: (_ids: string[]) => {},
    makeLink: (_ids: string[]) => {},
    makeRigid: (_ids: string[]) => {},
    selectLink: (_ids: string[]) => {},
    turnPlacing: () => {},
    insertModel: () => {},
    togglePicker: () => {},
    confirm: () => {},
    suppressActive: () => {},
    activeFeature: (): string | null => null,
    pickedStep: (): string | null => null,
    pickedSteps: (): string[] => [],
    deleteStep: (_id: string) => {},
    deleteSteps: (_ids: string[]) => {},
  });
  handlers.current = {
    homeJoints,
    togglePanel: (id: PanelId) => showPanel(panel === id ? "parts" : id),
    armToolPoint: () => {
      setTool("select");
      setToolPick(true);
      say("Click a point on a link to drag the arm by. Esc cancels.");
    },
    clearToolPoints: () => {
      store.edit((d) => ({ ...d, tools: undefined }), "Remove the tool points");
      say("Removed the tool points");
    },
    savePose: () => {
      const d = live.current.doc;
      const id = newId("p");
      const name = nextPoseName(d);
      store.edit((x) => savePose(x, { id, name, values: x.pose ?? {} }), `Save ${name}`);
      showPanel("parts");
      setRenameId(id);
      say(`Saved ${name}. Type a name, or press Enter to keep it.`);
    },
    checkClashes: () => {
      setSelection([]);
      setPropsOpen(true);
      if (!narrow) setPropsHidden(false);
      setClashOn(true);
    },
    sweepJoints: () => {
      setSelection([]);
      setPropsOpen(true);
      setSweepStart((n) => n + 1);
    },
    openExport: () => setExportOpen(true),
    exportSteps: () => exportBuildSteps(),
    recognise: () => {
      const meshes = parts.filter(asImported);
      const picked = meshes.filter((p) => selection.includes(p.id));
      const one = picked.length === 1 ? picked[0] : selection.length === 0 && meshes.length === 1 ? meshes[0] : null;
      if (!one)
        return say(
          meshes.length
            ? "Select one imported STL body, then choose Recognise features."
            : "Recognise features works on an imported STL or 3MF body. Import one first.",
        );
      startRecognise(one.id);
    },
    sendSteps: () => setSendOpen(true),
    openRender: () => openRender(),
    drawing: (act) =>
      act === "everyPart" || act === "fromSketches"
        ? onDrawing(act)
        : act === "partsList"
          ? drawingApi.current?.partsList()
          : act === "balloons"
            ? drawingApi.current?.autoBalloons()
            : act === "autoMarks"
              ? drawingApi.current?.autoMarks()
              : act === "arrange"
                ? drawingApi.current?.arrange()
                : act === "fit"
                  ? drawingApi.current?.fit()
                  : act === "finish"
                    ? setDrawing(null)
                    : act === "new"
                      ? onDrawing("new")
                      : act === "settings"
                        ? setSheetCard("settings")
                        : setDrawingTool(act),
    startTour: tour.start,
    printCheck: (c: PrintCheck) => {
      setCheck((now) => (now === c ? "none" : c));
      showPanel("print");
    },
    toggleProps: () => {
      if (!narrow) return setPropsHidden(!propsHidden);
      setPropsOpen((o) => !o);
      setPanel(null);
    },
    saveCloud: () => void files.saveCloud(),
    newModel,
    open,
    save,
    saveAs,
    doUndo,
    doRedo,
    duplicate,
    toggle,
    remove,
    armTool,
    armSurface,
    startConstruct,
    mirror,
    add,
    showPanel,
    setParamsOpen,
    setSettingsOpen,
    setTheme,
    say,
    moveMarker,
    setTimelineShown,
    timelineShown,
    group,
    ungroup,
    toggleHole,
    toggleReference,
    pocket,
    opening,
    mateGear,
    addRack: addRackTo,
    fitBelt: beltPicked,
    meshGears: meshPicked,
    makeLink,
    makeRigid,
    selectLink,
    turnPlacing: place.turn,
    insertModel: () => setInsertOpen(true),
    togglePicker: () => setPickerOpen((o) => !o),
    importReference: () => referenceInput.current?.click(),
    insertFile: () => insertInput.current?.click(),
    confirm: () =>
      recogniseOk.current
        ? recogniseOk.current()
        : extrude.session
          ? extrude.done()
          : revolve.session
            ? revolve.done()
            : pushpull.session
              ? pushpull.done()
              : hole.session
                ? hole.done()
                : mount.session
                  ? mount.done()
                  : tool === "gear"
                    ? gearApi.current?.done()
                    : tool === "decal"
                      ? decalApi.current?.done()
                      : tool === "canvas"
                        ? canvasApi.current?.done()
                        : construct.session
                          ? construct.done()
                          : tool === "loft"
                            ? loftApi.current?.done()
                            : tool === "sweep"
                              ? sweepApi.current?.done()
                              : tool === "split"
                                ? splitApi.current?.done()
                                : surfaceApi.current
                                  ? surfaceApi.current.done()
                                  : tool === "joint"
                                    ? jointApi.current?.stage === "parent" && jointApi.current.parent === undefined
                                      ? jointApi.current.pickParent(null)
                                      : jointApi.current?.done()
                                    : pattern.session
                                      ? pattern.done()
                                      : tool === "combine"
                                        ? combine(selection, combineOp, keepTools, combineFit)
                                        : finish.tool
                                          ? finish.done()
                                          : undefined,
    suppressActive: () => {
      if (activeFeatureId) suppressFeature(activeFeatureId);
    },
    activeFeature: () => activeFeatureId,
    pickedStep: () => pickedStep,
    pickedSteps: () => pickedSteps,
    deleteStep: deleteFeature,
    deleteSteps,
  };

  useEffect(() => {
    const h = () => handlers.current;
    const sel = () => live.current.selection;
    const hasSel = (c: CommandContext) => c.hasSelection;
    const list: Command[] = [
      {
        id: "file.new",
        label: "New model",
        group: "File",
        icon: "plus",
        keys: ["mod+n"],
        keywords: "start over clear reset blank empty fresh",
        run: () => h().newModel(),
      },
      { id: "file.open", label: "Open…", group: "File", icon: "folder", keys: ["mod+o"], run: () => void h().open(), keywords: "load file disk" },
      { id: "file.save", label: "Save", group: "File", icon: "save", keys: ["mod+s"], run: () => void h().save(), keywords: "disk download file" },
      {
        id: "file.saveAs",
        label: "Save as…",
        group: "File",
        icon: "save",
        keys: ["shift+mod+s"],
        run: () => void h().saveAs(),
        keywords: "disk download copy file",
      },
      {
        id: "file.saveCloud",
        label: "Save to your account",
        group: "File",
        icon: "cloud",
        run: () => h().saveCloud(),
        keywords: "cloud online upload version",
      },
      { id: "go.library", label: "My models", group: "File", icon: "folder", run: () => go("#/library"), keywords: "library cloud account open" },
      { id: "go.account", label: "Account", group: "Help", icon: "user", run: () => go("#/account"), keywords: "sign in profile password" },
      {
        id: "file.import",
        label: "Import STL, STEP or 3MF…",
        group: "File",
        icon: "upload",
        run: () => void h().open(),
        keywords: "open add mesh stl step stp 3mf",
      },
      {
        id: "file.insert",
        scope: "model",
        label: "Insert a file…",
        group: "File",
        icon: "upload",
        run: () => h().insertFile(),
        keywords: "upload add stl step stp 3mf mesh component assembly place into this model",
      },
      {
        id: "file.importReference",
        label: "Import as a reference…",
        group: "File",
        icon: "ghost",
        run: () => h().importReference(),
        keywords: "design around mount servo stl step 3mf not printed",
      },
      {
        id: "file.export",
        label: "Export…",
        group: "File",
        icon: "download",
        keys: ["mod+e"],
        run: () => h().openExport(),
        keywords: "stl 3mf step print slicer",
      },
      {
        id: "file.sendSteps",
        label: "Send to kevsrobots…",
        group: "File",
        icon: "upload",
        run: () => h().sendSteps(),
        keywords: "projects publish build steps instructions upload",
      },
      {
        id: "file.exportSteps",
        label: "Export build steps (.zip)…",
        group: "File",
        icon: "image",
        run: () => h().exportSteps(),
        keywords: "instructions pictures markdown",
      },
      { id: "edit.undo", label: "Undo", group: "Edit", icon: "undo", keys: ["mod+z"], run: () => h().doUndo(), when: (c) => c.canUndo },
      { id: "edit.redo", label: "Redo", group: "Edit", icon: "redo", keys: ["shift+mod+z", "mod+y"], run: () => h().doRedo(), when: (c) => c.canRedo },
      {
        id: "edit.selectAll",
        scope: "model",
        label: "Select all parts",
        group: "Edit",
        icon: "arrow",
        keys: ["mod+a"],
        run: () => setSelection(live.current.parts.map((p) => p.id)),
        when: () => live.current.parts.length > 0,
      },
      {
        id: "edit.rename",
        scope: "model",
        label: "Rename part",
        group: "Edit",
        icon: "pencil",
        keys: ["f2"],
        run: () => {
          h().showPanel("parts");
          setRenameId(sel()[0] ?? null);
        },
        when: (c) => c.hasSelection && sel().length === 1,
      },
      { id: "edit.duplicate", scope: "model", label: "Duplicate", group: "Edit", icon: "copy", keys: ["mod+d"], run: () => h().duplicate(sel()), when: hasSel },
      {
        id: "edit.hide",
        scope: "model",
        label: "Hide or show",
        group: "Edit",
        icon: "eye",
        keys: ["shift+h"],
        run: () => h().toggle(sel(), "hidden"),
        when: hasSel,
      },
      {
        id: "edit.delete",
        scope: "model",
        label: "Delete",
        group: "Edit",
        icon: "trash",
        keys: ["delete", "backspace"],
        // A step picked on the timeline is deleted from it; parts picked anywhere else get a delete step.
        run: () => {
          const steps = h().pickedSteps();
          if (steps.length > 1) h().deleteSteps(steps);
          else if (steps.length) h().deleteStep(steps[0]!);
          else h().remove(sel());
        },
        when: (c) => c.hasSelection || h().pickedSteps().length > 0,
      },
      ...TOOLS.map<Command>((t) => ({
        id: `tool.${t.id}`,
        scope: "model",
        label: t.label,
        group: "Tools",
        icon: t.icon,
        keys: t.key ? [t.key] : undefined,
        run: () => (t.id === "construct" ? h().startConstruct("offset") : h().armTool(t.id)),
        keywords: t.title,
      })),
      ...(["extrude", "revolve", "sweep", "loft"] as const).map<Command>((k) => ({
        id: `surface.${k}`,
        scope: "model",
        label: `${k[0]!.toUpperCase()}${k.slice(1)} as a surface`,
        group: "Tools",
        icon: k,
        run: () => h().armSurface(k),
        keywords: "surface sheet walls open no ends",
      })),
      ...CONSTRUCT_KINDS.map<Command>((k) => ({
        id: `construct.${k.id}`,
        scope: "model",
        label: k.label,
        group: "Tools",
        icon: k.what === "plane" ? "plane" : k.what === "axis" ? "axis" : "point",
        run: () => h().startConstruct(k.id),
        keywords: `construction ${k.what} ${k.title}`,
      })),
      {
        id: "panel.library",
        scope: "model",
        label: "Library",
        group: "Tools",
        icon: "shapes",
        run: () => h().togglePanel("library"),
        keywords: "parts shapes box cylinder",
      },
      {
        id: "panel.catalogue",
        scope: "model",
        label: "Catalogue",
        group: "Tools",
        icon: "screw",
        run: () => h().togglePanel("robot"),
        keywords: "robot parts servo motor",
      },
      {
        id: "tool.mirror",
        scope: "model",
        label: "Mirror",
        group: "Tools",
        icon: "flipH",
        run: () => h().mirror(),
        keywords: "mirror image flip symmetric copy across a plane",
      },
      {
        id: "timeline.suppress",
        scope: "model",
        label: "Suppress or unsuppress the step",
        group: "Timeline",
        icon: "eyeOff",
        keys: ["mod+/"],
        run: () => h().suppressActive(),
        when: () => !!h().activeFeature(),
        keywords: "skip disable timeline",
      },
      {
        id: "edit.group",
        scope: "model",
        label: "Group",
        group: "Edit",
        icon: "combine",
        keys: ["mod+g"],
        run: () => h().group(sel()),
        when: () => sel().length > 1,
        keywords: "join holes combine union",
      },
      {
        id: "edit.ungroup",
        scope: "model",
        label: "Ungroup",
        group: "Edit",
        icon: "unlink",
        keys: ["shift+mod+g"],
        run: () => h().ungroup(sel()),
        when: hasSel,
      },
      {
        id: "edit.hole",
        scope: "model",
        label: "Hole or solid",
        group: "Edit",
        icon: "hole",
        run: () => h().toggleHole(sel()),
        when: hasSel,
        keywords: "cut subtract tinkercad",
      },
      {
        id: "edit.reference",
        scope: "model",
        label: "Reference or printed",
        group: "Edit",
        icon: "ghost",
        run: () => h().toggleReference(sel()),
        when: hasSel,
        keywords: "design around mount stl not printed",
      },
      {
        id: "edit.pocket",
        scope: "model",
        label: "Cut pocket",
        group: "Edit",
        icon: "extrude",
        run: () => h().pocket(sel()[0]!),
        when: () => sel().length === 1 && !!live.current.parts.find((p) => p.id === sel()[0])?.catalogue,
        keywords: "robot part catalogue cutout mount servo screw holes",
      },
      {
        id: "edit.opening",
        scope: "model",
        label: "Connector opening",
        group: "Edit",
        icon: "extrude",
        run: () => h().opening(sel()[0]!),
        when: () => sel().length === 1 && isBoardPart(live.current.parts.find((p) => p.id === sel()[0])),
        keywords: "usb socket jack plug cut hole wall case enclosure board pcb clearance",
      },
      {
        id: "gear.mate",
        scope: "model",
        label: "Add mating gear",
        group: "Edit",
        icon: "gear",
        run: () => h().mateGear(sel()[0]!),
        when: () => sel().length === 1 && live.current.doc.features.some((f) => f.type === "gear" && (f.form ?? "spur") === "spur" && f.body.id === sel()[0]),
        keywords: "gear mesh pair drive ratio",
      },
      {
        id: "gear.rack",
        scope: "model",
        label: "Add rack",
        group: "Edit",
        icon: "gear",
        run: () => h().addRack(sel()[0]!),
        when: () => sel().length === 1 && live.current.doc.features.some((f) => f.type === "gear" && (f.form ?? "spur") === "spur" && f.body.id === sel()[0]),
        keywords: "gear rack linear drive",
      },
      {
        id: "gear.belt",
        scope: "model",
        label: "Fit a belt",
        group: "Edit",
        icon: "gear",
        run: () => h().fitBelt(sel()),
        when: () => sel().length === 2 && sel().every((id) => live.current.doc.features.some((f) => f.type === "gear" && f.form === "gt2" && f.body.id === id)),
        keywords: "gt2 timing belt pulley length centre distance",
      },
      {
        id: "gear.mesh",
        scope: "model",
        label: "Mesh gears",
        group: "Edit",
        icon: "gear",
        run: () => h().meshGears(sel()),
        when: () => sel().length === 2 && sel().every((id) => live.current.doc.features.some((f) => f.type === "gear" && f.body.id === id)),
        keywords: "gear pair centre distance drive ratio",
      },
      {
        id: "pose.home",
        scope: "model",
        label: "Move the joints home",
        group: "View",
        icon: "home",
        run: () => h().homeJoints(),
        when: () => !!livePoseRef.current || !!live.current.doc.pose,
        keywords: "pose reset joints zero",
      },
      {
        id: "view.centres",
        scope: "model",
        label: "Show or hide centres of mass",
        group: "View",
        icon: "joint",
        run: () => setCentresShown((on) => !on),
        keywords: "mass weight balance com links robot",
      },
      {
        id: "pose.tool",
        scope: "model",
        label: "Set tool point",
        group: "Edit",
        icon: "point",
        run: () => h().armToolPoint(),
        when: () => build(live.current.doc).joints.some(movable),
        keywords: "ik inverse kinematics gripper tip end effector arm drag robot",
      },
      {
        id: "pose.save",
        scope: "model",
        label: "Save pose",
        group: "Edit",
        icon: "joint",
        run: () => h().savePose(),
        when: () => build(live.current.doc).joints.some(movable),
        keywords: "named pose robot arm joints remember position",
      },
      {
        id: "tool.recognise",
        scope: "model",
        label: "Recognise features…",
        group: "Tools",
        icon: "shapes",
        run: () => h().recognise(),
        keywords: "stl mesh convert editable holes reverse engineer import 3mf",
      },
      {
        id: "check.clashes",
        scope: "model",
        label: "Check for clashes",
        group: "Edit",
        icon: "warning",
        run: () => h().checkClashes(),
        when: () => live.current.parts.length > 1,
        keywords: "collision interference overlap touch intersect robot pose",
      },
      {
        id: "check.sweep",
        scope: "model",
        label: "Sweep the joints for clashes",
        group: "Edit",
        icon: "joint",
        run: () => h().sweepJoints(),
        when: () => live.current.parts.length > 1 && build(live.current.doc).joints.some(movable),
        keywords: "collision range limits robot arm joints self hit",
      },
      {
        id: "pose.tool.clear",
        scope: "model",
        label: "Remove the tool points",
        group: "Edit",
        icon: "point",
        run: () => h().clearToolPoints(),
        when: () => !!live.current.doc.tools?.length,
        keywords: "ik inverse kinematics gripper tip end effector",
      },
      {
        id: "drive.add",
        scope: "model",
        label: "Drive link",
        group: "Edit",
        icon: "gear",
        run: () => setDriveDialog({}),
        when: () => build(live.current.doc).joints.filter(movable).length >= 2,
        keywords: "drive gear belt rack ratio mimic joint robot link",
      },
      {
        id: "drive.together",
        scope: "model",
        label: "Link joints",
        group: "Edit",
        icon: "link",
        run: () => setDriveDialog({ together: true }),
        when: () => build(live.current.doc).joints.filter(movable).length >= 2,
        keywords: "motion link joints together wheels turn same speed mimic couple",
      },
      {
        id: "view.props",
        label: "Show or hide properties",
        group: "View",
        icon: "info",
        run: () => h().toggleProps(),
        keywords: "panel this part details collapse",
      },
      {
        id: "view.board.components",
        scope: "model",
        label: "Show or hide the board's components",
        group: "View",
        icon: "pcb",
        run: () => {
          const ids = componentBodies(live.current.doc, live.current.parts);
          setHidden(
            ids,
            ids.some((id) => !live.current.doc.looks[id]?.hidden),
            "parts",
            "the board's components",
          );
        },
        when: () => componentBodies(live.current.doc, live.current.parts).length > 0,
        keywords: "bare pcb circuit board electronics parts silkscreen copper jigsaw",
      },
      {
        id: "view.joints",
        scope: "model",
        label: "Show or hide joints",
        group: "View",
        icon: "joint",
        run: () => {
          const ids = live.current.doc.features.filter((f) => f.type === "joint").map((f) => f.id);
          setHidden(
            ids,
            ids.some((id) => !live.current.doc.looks[id]?.hidden),
            "sketches",
            "joints",
          );
        },
        when: () => live.current.doc.features.some((f) => f.type === "joint"),
        keywords: "robot joint axis arrow glyph",
      },
      {
        id: "link.make",
        scope: "model",
        label: "New component",
        group: "Edit",
        icon: "component",
        run: () => h().makeLink(sel()),
        keywords: "robot rigid link body group joint urdf assembly part",
      },
      {
        id: "model.insert",
        scope: "model",
        label: "Insert model",
        group: "Tools",
        icon: "insertModel",
        keys: ["shift+i"],
        run: () => h().insertModel(),
        keywords: "assembly my models library bcad component place another model part",
      },
      {
        id: "view.models",
        scope: "model",
        label: "My models panel",
        group: "View",
        icon: "folder",
        run: () => h().togglePicker(),
        keywords: "model picker projects folders saved models insert linked component side panel",
      },
      {
        id: "rigid.make",
        scope: "model",
        label: "Rigid group",
        group: "Edit",
        icon: "lock",
        run: () => h().makeRigid(sel()),
        when: () => sel().length > 1,
        keywords: "lock together assemble move as one fixed step assembly",
      },
      {
        id: "link.select",
        scope: "model",
        label: "Select component",
        group: "Edit",
        icon: "component",
        run: () => h().selectLink(sel()),
        when: () => live.current.parts.some((p) => sel().includes(p.id) && !!p.link),
        keywords: "robot rigid link bodies",
      },
      {
        id: "place.turn",
        scope: "model",
        label: "Turn the part 90°",
        group: "Tools",
        icon: "revolve",
        keys: ["t"],
        run: () => h().turnPlacing(),
        when: () => live.current.placing,
        keywords: "robot part catalogue rotate",
      },
      {
        id: "tool.confirm",
        scope: "model",
        label: "Finish the tool",
        group: "Tools",
        icon: "check",
        keys: ["enter"],
        run: () => h().confirm(),
        when: () =>
          recogniseOk.current !== null ||
          [
            "extrude",
            "revolve",
            "loft",
            "sweep",
            "split",
            "pushpull",
            "hole",
            "mount",
            "gear",
            "decal",
            "canvas",
            "joint",
            "pattern",
            "combine",
            "fillet",
            "shell",
            "offsetFace",
            "offsetSurface",
            "thicken",
            "patch",
            "stitch",
            "unstitch",
            "trim",
            "extend",
            "untrim",
            "mergeFaces",
            "closeHoles",
            "ruled",
            "boundaryFill",
            "deleteFace",
            "replaceFace",
            "construct",
          ].includes(live.current.tool),
      },
      ...([...PRIMITIVES] as PartKind[]).map<Command>((k) => ({
        id: `add.${k}`,
        label: `Add a ${KIND_LABEL[k].toLowerCase()}`,
        group: "Tools",
        icon: partIcon(k),
        run: () => h().add(k),
        keywords: "part primitive shape",
      })),
      {
        id: "timeline.start",
        label: "Roll back to the start",
        group: "Timeline",
        icon: "skipStart",
        keys: ["alt+home"],
        run: () => h().moveMarker(0),
        when: () => live.current.at > 0,
      },
      {
        id: "timeline.back",
        label: "Step back on the timeline",
        group: "Timeline",
        icon: "stepBack",
        keys: ["alt+arrowleft"],
        run: () => h().moveMarker(live.current.at - 1),
        when: () => live.current.at > 0,
        keywords: "roll back history",
      },
      {
        id: "timeline.forward",
        label: "Step forward on the timeline",
        group: "Timeline",
        icon: "stepForward",
        keys: ["alt+arrowright"],
        run: () => h().moveMarker(live.current.at + 1),
        when: () => live.current.at < live.current.doc.features.length,
      },
      {
        id: "timeline.end",
        label: "Go to the end of the timeline",
        group: "Timeline",
        icon: "skipEnd",
        keys: ["alt+end"],
        run: () => h().moveMarker(Infinity),
        when: () => live.current.at < live.current.doc.features.length,
      },
      {
        id: "timeline.toggle",
        label: "Show or hide the timeline",
        group: "View",
        icon: "history",
        run: () => h().setTimelineShown(!h().timelineShown),
        keywords: "steps features history",
      },
      ...PANELS.map<Command>((p) => ({ id: `panel.${p.id}`, label: `Show ${p.label}`, group: "Panels", icon: p.icon, run: () => h().showPanel(p.id) })),
      {
        id: "panel.params",
        label: "Show Parameters",
        group: "Panels",
        icon: "sliders",
        run: () => h().setParamsOpen(true),
        keywords: "user model sizes expressions",
      },
      {
        id: "panel.settings",
        label: "Show Settings",
        group: "Panels",
        icon: "settings",
        run: () => h().setSettingsOpen(true),
        keywords: "preferences theme ai key ask",
      },
      ...(Object.keys(THEME_LABEL) as ThemeSetting[]).map<Command>((t) => ({
        id: `theme.${t}`,
        label: `Theme: ${THEME_LABEL[t]}`,
        group: "Theme",
        icon: t === "light" ? "sun" : t === "system" ? "settings" : "moon",
        run: () => h().setTheme(t),
      })),
      {
        id: "view.render",
        label: "Render",
        group: "View",
        icon: "sun",
        keys: ["shift+r"],
        run: () => h().openRender(),
        keywords: "photo picture image path trace blender",
      },
      {
        id: "drawing.new",
        scope: "model",
        label: "New drawing",
        group: "File",
        icon: "drawing",
        run: () => h().drawing("new"),
        keywords: "2d sheet page paper technical views dimensions",
      },
      {
        id: "drawing.everyPart",
        scope: "model",
        label: "Drawing of every part",
        group: "File",
        icon: "drawing",
        run: () => h().drawing("everyPart"),
        keywords: "2d sheets pages all components bodies each part drawing batch",
      },
      {
        id: "drawing.fromSketches",
        scope: "model",
        label: "Drawing from sketches",
        group: "File",
        icon: "drawing",
        run: () => h().drawing("fromSketches"),
        keywords: "2d sheets pages each sketch profile dimensions sizes drawing",
      },
      {
        id: "drawing.partsList",
        scope: "drawing",
        label: "Parts list",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("partsList"),
        keywords: "bill of materials bom table items count quantity",
      },
      {
        id: "drawing.balloons",
        scope: "drawing",
        label: "Add balloons",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("balloons"),
        keywords: "item numbers callouts parts list automatic bubbles",
      },
      {
        id: "drawing.baseView",
        scope: "drawing",
        label: "Base view",
        group: "Tools",
        icon: "drawing",
        keys: ["b"],
        run: () => h().drawing("base"),
        keywords: "front top side isometric place",
      },
      {
        id: "drawing.projectedView",
        scope: "drawing",
        label: "Projected view",
        group: "Tools",
        icon: "drawing",
        keys: ["p"],
        run: () => h().drawing("projected"),
        keywords: "orthographic top side isometric first third angle",
      },
      {
        id: "drawing.sectionView",
        scope: "drawing",
        label: "Section view",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("section"),
        keywords: "cut cutting line plane hatch inside cross a-a",
      },
      {
        id: "drawing.detailView",
        scope: "drawing",
        label: "Detail view",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("detail"),
        keywords: "enlarge circle zoom larger scale",
      },
      {
        id: "drawing.break",
        scope: "drawing",
        label: "Break",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("break"),
        keywords: "broken view shorten long part break lines",
      },
      // The note tools (#573) and Balloon (#574): label, kind and what else finds them.
      ...(
        [
          ["Text", "text", "note words label general"],
          ["Leader", "leader", "note arrow callout point"],
          ["Hole note", "hole", "callout thread tapped counterbore countersink depth diameter"],
          ["Surface finish", "finish", "roughness ra texture symbol"],
          ["Datum", "datum", "reference letter gd&t symbol"],
          ["Feature control frame", "frame", "tolerance gd&t position flatness geometric symbol"],
          ["Balloon", "balloon", "item number callout parts list bubble"],
        ] as const
      ).map(([label, kind, keywords]): Command => ({
        id: `drawing.note-${kind}`,
        scope: "drawing",
        label,
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing(`note-${kind}`),
        keywords,
      })),
      {
        id: "drawing.dimension",
        scope: "drawing",
        label: "Dimension",
        group: "Tools",
        icon: "dimension",
        keys: ["d"],
        run: () => h().drawing("dimension"),
        keywords: "size length distance angle radius diameter measure",
      },
      {
        id: "drawing.autoDimension",
        scope: "drawing",
        label: "Auto dimension",
        group: "Tools",
        icon: "dimension",
        run: () => h().drawing("auto"),
        keywords: "automatic sizes baseline chain datum density recipe",
      },
      {
        id: "drawing.arrange",
        scope: "drawing",
        label: "Arrange dimensions",
        group: "Tools",
        icon: "dimension",
        run: () => h().drawing("arrange"),
        keywords: "tidy stack rows sizes sort space",
      },
      {
        id: "drawing.centreMark",
        scope: "drawing",
        label: "Centre mark",
        group: "Tools",
        icon: "drawing",
        keys: ["c"],
        run: () => h().drawing("centre-mark"),
        keywords: "center cross hole",
      },
      {
        id: "drawing.centrePattern",
        scope: "drawing",
        label: "Centre mark pattern",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("centre-pattern"),
        keywords: "center bolt pitch circle holes",
      },
      {
        id: "drawing.centreLine",
        scope: "drawing",
        label: "Centre line",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("centre-line"),
        keywords: "center axis midway",
      },
      {
        id: "drawing.extension",
        scope: "drawing",
        label: "Edge extension",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("extension"),
        keywords: "corner meet",
      },
      {
        id: "drawing.autoMarks",
        scope: "drawing",
        label: "Add centre marks to this view",
        group: "Tools",
        icon: "drawing",
        run: () => h().drawing("autoMarks"),
        keywords: "center holes axes all",
      },
      {
        id: "drawing.export",
        scope: "drawing",
        label: "Export drawing",
        group: "File",
        icon: "download",
        run: () => h().drawing("export"),
        keywords: "pdf svg dxf png print save",
      },
      { id: "drawing.fit", scope: "drawing", label: "Fit the sheet in the view", group: "View", icon: "frame", keys: ["f"], run: () => h().drawing("fit") },
      {
        id: "drawing.settings",
        scope: "drawing",
        label: "Sheet settings",
        group: "File",
        icon: "settings",
        run: () => h().drawing("settings"),
        keywords: "page size title block",
      },
      { id: "drawing.finish", scope: "drawing", label: "Finish drawing", group: "File", icon: "finish", run: () => h().drawing("finish") },
      {
        id: "electronics.schematic",
        scope: "model",
        label: "Schematic",
        group: "Tools",
        icon: "schematic",
        run: () => showView("schematic", live.current.doc.electronics),
        keywords: "electronics circuit diagram pcb board eagle kicad wire symbol",
      },
      {
        id: "electronics.pcb",
        scope: "model",
        label: "PCB",
        group: "Tools",
        icon: "pcb",
        run: () => showView("pcb", live.current.doc.electronics),
        keywords: "electronics circuit board layout footprint copper track eagle kicad",
      },
      {
        id: "view.fullscreen",
        label: "Full screen",
        group: "View",
        icon: "expand",
        run: () => void import("./fullscreen").then((m) => m.switchFullscreen(h().say)),
        keywords: "fullscreen phone tablet",
      },
      {
        id: "ai.ask",
        label: "Ask AI",
        group: "Tools",
        icon: "sparkle",
        keys: ["mod+i"],
        run: toggleAi,
        keywords: "ai claude chatgpt gemini describe generate build assistant llm",
      },
      { id: "help.palette", label: "Find a command", group: "Help", icon: "search", keys: ["mod+k", "/"], run: () => setPaletteOpen(true) },
      { id: "print.overhangs", label: "Check overhangs", group: "View", icon: "printer", run: () => h().printCheck("overhang"), keywords: "support print 45" },
      {
        id: "print.thin",
        label: "Check thin walls",
        group: "View",
        icon: "printer",
        run: () => h().printCheck("thin"),
        keywords: "wall thickness print nozzle",
      },
      { id: "help.report", label: "Report a problem", group: "Help", icon: "warning", run: () => setReport({}), keywords: "bug crash error feedback" },
      { id: "help.tour", label: "Take the tour", group: "Help", icon: "info", run: () => h().startTour(), keywords: "help start learn guide" },
      { id: "help.shortcuts", label: "Keyboard shortcuts", group: "Help", icon: "keyboard", keys: ["?"], run: () => setShortcutsOpen(true) },
      {
        id: "help.learn",
        label: "Learn BetterCad",
        group: "Help",
        icon: "link",
        run: () => window.open(COURSE_URL, "_blank", "noopener"),
        keywords: "course lessons tutorial kevsrobots",
      },
      {
        id: "help.welcome",
        label: "Welcome",
        group: "Help",
        icon: "home",
        run: showWelcome,
        keywords: "start splash community starting points samples recent",
      },
      { id: "help.tips", label: "Tips", group: "Help", icon: "bulb", run: showTips, keywords: "hints help getting started" },
      { id: "help.whatsNew", label: "What's new", group: "Help", icon: "star", run: showWhatsNew, keywords: "release notes changes update changelog" },
      { id: "help.about", label: "About BetterCad", group: "Help", icon: "info", run: () => setAboutOpen(true), keywords: "version licence licenses" },
    ];
    if (import.meta.env.DEV || import.meta.env.VITE_GALLERY) {
      list.push({ id: "help.gallery", label: "Component gallery", group: "Help", icon: "template", run: () => (window.location.hash = "#/gallery") });
    }
    return registry.register(list);
  }, [registry, showWhatsNew, showTips, showWelcome, setHidden, toggleAi]);

  // One keyboard handler for the whole editor. Escape goes through the layered stack instead.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key === "Escape" || live.current.dialogOpen || !activeRef.current) return;
      registry.dispatch(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [registry]);

  const commands = registry.list();
  const isEnabled = useCallback((id: string) => registry.enabled(id), [registry]);
  const activeTool = TOOLS.find((t) => t.id === tool)!;
  const selectedParts = useMemo(() => parts.filter((p) => selection.includes(p.id)), [parts, selection]);

  // The active tile: the one last clicked while its parts stay selected, else the last built step that touches them.
  const activeFeatureId = useMemo(() => {
    if (!selection.length) return null;
    const touches = (f: Feature) => featureParts(f).some((id) => selection.includes(id));
    const clicked = doc.features.find((f) => f.id === activeFeature);
    if (clicked && touches(clicked)) return clicked.id;
    return [...doc.features.slice(0, at)].reverse().find(touches)?.id ?? null;
  }, [selection, activeFeature, doc.features, at]);

  const summary = useCallback((f: Feature) => featureSummary(doc, f), [doc]);
  // A step's tool closing ends the change to it.
  useEffect(() => {
    if (tool === "select" && editingStep) setEditingStep(null);
  }, [tool, editingStep]);
  const kernelPerf = useMemo(
    () => (vp.stats && kernel.stats ? { ...kernel.stats, nameOf: (id: string) => doc.features.find((f) => f.id === id)?.name ?? id } : null),
    [vp.stats, kernel.stats, doc.features],
  );
  const timelineWarning =
    earlierWarning(doc, at, sketch.editingId ?? editingStep) ?? moveText(doc, moveNote, failed) ?? recoveredText(doc, kernel.recovered, at);
  const volumes = useMemo(() => new Map([...kernel.bodies].map(([id, b]) => [id, b.measure.volume])), [kernel.bodies]);
  const sizes = useMemo(
    () =>
      new Map(
        [...kernel.bodies].map(([id, b]) => {
          const { min, max } = b.measure.bbox;
          return [id, { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] }];
        }),
      ),
    [kernel.bodies],
  );

  // ---- print readiness (#100, #105)
  const measures = useMemo(() => new Map([...kernel.bodies].map(([id, b]) => [id, { area: b.measure.area, bbox: b.measure.bbox as Box3 }])), [kernel.bodies]);
  measuresRef.current = measures;
  const printer = printerOf(doc.print);
  const [showBed, setShowBedState] = useState(() => recall("bettercad.showBed") !== "0");
  const setShowBed = useCallback((on: boolean) => {
    setShowBedState(on);
    keep("bettercad.showBed", on ? "1" : "0");
  }, []);
  const coarse = !!window.matchMedia?.("(pointer: coarse)").matches;
  const cubeMenu: MenuEntry[] = [
    ...vp.cubeMenu,
    { kind: "separator", id: "s-bed" },
    { id: "bed", label: "Show build volume", checked: showBed, multiple: true, onSelect: () => setShowBed(!showBed) },
    ...(anyHidden ? [{ id: "unhide-all", label: "Unhide all", icon: "eye" as const, onSelect: () => isolate(null) }] : []),
    // The bare board (#1083): the board's components hidden, so its copper and silkscreen show as they will be made.
    ...(boardBits.length
      ? [
          {
            id: "bare-board",
            label: "Show the board's components",
            checked: !bare,
            multiple: true,
            onSelect: () => setHidden(boardBits, !bare, "parts", "the board's components"),
          },
        ]
      : []),
    // Phones and tablets: the view bar's Full screen button lives here now.
    ...(coarse
      ? [{ id: "fullscreen", label: "Full screen", icon: "expand" as const, onSelect: () => void import("./fullscreen").then((m) => m.switchFullscreen(say)) }]
      : []),
  ];
  /** The bodies that print: shown, not holes, and measured by the kernel. */
  const printBoxes = useMemo(() => {
    const out = new Map<string, Box3>();
    for (const p of parts) if (printed(p) && measures.has(p.id)) out.set(p.id, measures.get(p.id)!.bbox);
    return out;
  }, [parts, measures]);
  const printBox = useMemo(() => unionBox([...printBoxes.values()]), [printBoxes]);
  const fitProblem = fitMessage(fitCheck(printBox, printer), printer);
  const offBed = useMemo(() => (showBed ? new Set(outside(printBoxes, printer)) : undefined), [showBed, printBoxes, printer]);
  const modelWeight = useMemo(() => {
    const shown = parts.filter(printed);
    if (!shown.length || shown.some((p) => !measures.has(p.id) || p.imported?.mesh)) return null;
    const volume = shown.reduce((a, p) => a + (volumes.get(p.id) ?? 0), 0);
    const area = shown.reduce((a, p) => a + measures.get(p.id)!.area, 0);
    return estimateWeight({ volume, area, density: materialOf(doc.print?.material).density, infill: doc.print?.infill ?? DEFAULT_INFILL });
  }, [parts, measures, volumes, doc.print]);
  const changePrint = useCallback(
    (change: Partial<PrintSettings>) =>
      store.edit((d) => ({ ...d, print: { ...d.print, ...change } }), change.printer ? "Choose a printer" : "Change print settings"),
    [store],
  );
  const centreOnBed = useCallback(() => {
    if (!printBox) return;
    const delta = centreMove(printBox);
    if (Math.abs(delta.x) + Math.abs(delta.y) + Math.abs(delta.z) < 1e-6) return say("The model is already centred on the bed");
    const ids = parts.filter((p) => !p.hidden).map((p) => p.id);
    store.edit((d) => {
      let x = d;
      let pos = marker === null ? undefined : at;
      for (const id of ids) {
        const part = parts.find((p) => p.id === id)!;
        x = placePart(
          x,
          id,
          { x: part.position.x + delta.x, y: part.position.y + delta.y, z: part.position.z + delta.z },
          part.rotation ?? { x: 0, y: 0, z: 0 },
          pos,
        );
        if (pos !== undefined) pos++;
      }
      return x;
    }, "Centre on bed");
    say("Centred the model on the bed");
  }, [printBox, parts, store, say, at, marker]);
  // Print checks (#101, #102): one at a time, tinting the bodies that print.
  const [check, setCheck] = useState<PrintCheck>("none");
  const [overhangAngle, setOverhangAngle] = useState(45);
  const [thinWall, setThinWall] = useState<number | null>(null);
  const thinLimit = thinWall ?? printer.nozzle * 2;
  const printBodies = useMemo(
    () => parts.filter((p) => printed(p) && kernel.bodies.has(p.id)).map((p) => ({ id: p.id, mesh: kernel.bodies.get(p.id)!.mesh })),
    [parts, kernel.bodies],
  );
  const overhangResult = useMemo(() => {
    if (check !== "overhang") return null;
    const values = new Map<string, Float32Array>();
    const areas: CheckArea[] = [];
    for (const b of printBodies) {
      const r = overhangs(b.mesh, overhangAngle, 0);
      values.set(b.id, r.values);
      areas.push(...r.areas);
    }
    return { values, areas: areas.sort((a, b) => b.area - a.area) };
  }, [check, printBodies, overhangAngle]);
  const [thinResult, setThinResult] = useState<{ values: Map<string, Float32Array>; areas: CheckArea[] } | null>(null);
  const kernelCall = kernel.call;
  useEffect(() => {
    setThinResult(null);
    if (check !== "thin" || !printBodies.length) return;
    let pending: { cancel(): void } | null = null;
    const t = setTimeout(() => {
      const call = kernelCall("thickness", {
        bodies: printBodies.map((b) => ({ id: b.id, positions: b.mesh.positions, indices: b.mesh.indices })),
        threshold: thinLimit,
      });
      call?.then(
        (r) => {
          const areas = r.flatMap((x) => x.areas).sort((a, b) => (a.min ?? 0) - (b.min ?? 0));
          setThinResult({ values: new Map(r.map((x) => [x.id, x.values])), areas });
        },
        () => undefined,
      );
      pending = call;
    }, 300);
    return () => {
      clearTimeout(t);
      pending?.cancel();
    };
  }, [check, printBodies, thinLimit, kernelCall]);
  const checkResult = check === "overhang" ? overhangResult : check === "thin" ? thinResult : null;
  // Draft analysis (#903) tints the same way, while its tool is open.
  const [draftTint, setDraftTint] = useState<Map<string, Float32Array> | null>(null);
  // Zebra stripes (#901) and the normals view (#862) are a material their tool hands to the view while it is open.
  const [zebraSkin, setZebraSkin] = useState<Material | null>(null);

  // Orientation suggestions (#103): worked out in the kernel while the Print panel is open, once per build.
  const [orientWeights, setOrientWeightsState] = useState<OrientWeights>(readOrientWeights);
  const setOrientWeights = useCallback((w: OrientWeights) => {
    setOrientWeightsState(w);
    keep(ORIENT_KEY, JSON.stringify(w));
  }, []);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const printOpen = panel === "print";
  useEffect(() => {
    setSuggestions(null);
    if (!printOpen || !printBodies.length) return;
    let pending: { cancel(): void } | null = null;
    const t = setTimeout(() => {
      const call = kernelCall("orient", {
        bodies: printBodies.map((b) => ({ positions: b.mesh.positions, indices: b.mesh.indices, faceTris: b.mesh.faceTris })),
        limit: overhangAngle,
        weights: orientWeights,
      });
      call?.then(
        (list) => {
          const engine = vp.ref.current?.engine();
          setSuggestions(list.map((o) => ({ ...o, picture: engine?.posed(o.turn, 96, 64) ?? null })));
        },
        () => undefined,
      );
      pending = call;
    }, 300);
    return () => {
      clearTimeout(t);
      pending?.cancel();
    };
  }, [printOpen, printBodies, overhangAngle, orientWeights, kernelCall, vp.ref]);
  const layDown = useCallback(
    (o: Orientation) => {
      if (o.current) return say("It already lies this way");
      // Where the printing bodies end up once turned, to sit them on the middle of the bed.
      const min: [number, number, number] = [Infinity, Infinity, Infinity];
      const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      for (const b of printBodies) {
        const P = b.mesh.positions;
        for (let i = 0; i < P.length; i += 3) {
          const q = applyTurn(o.turn, [P[i]!, P[i + 1]!, P[i + 2]!]);
          for (let k = 0; k < 3; k++) {
            min[k] = Math.min(min[k]!, q[k]!);
            max[k] = Math.max(max[k]!, q[k]!);
          }
        }
      }
      const delta = centreMove({ min, max });
      const ids = parts.filter((p) => !p.hidden).map((p) => p.id);
      store.edit((d) => {
        let x = d;
        let pos = marker === null ? undefined : at;
        for (const id of ids) {
          const part = parts.find((p) => p.id === id)!;
          const turned = turnPlacement(part, o.turn);
          const position = { x: turned.position.x + delta.x, y: turned.position.y + delta.y, z: turned.position.z + delta.z };
          x = placePart(x, id, position, turned.rotation, pos);
          if (pos !== undefined) pos++;
        }
        return x;
      }, "Lay it on the bed");
      say("Turned the model and laid it on the middle of the bed");
    },
    [printBodies, parts, store, say, at, marker],
  );
  const showArea = useCallback((a: CheckArea) => vp.ref.current?.engine()?.fitBox(a.box.min, a.box.max), [vp.ref]);

  // Printed holes (#104): steps made at another offset, which Update brings to the one set now.
  const holeOffset = holeOffsetOf(doc.print);
  const staleHoles = useMemo(
    () =>
      doc.features.filter(
        (f): f is HoleFeature => f.type === "hole" && f.fit === "printed" && f.size !== "custom" && Math.abs((f.offset ?? 0.4) - holeOffset) > 1e-9,
      ),
    [doc.features, holeOffset],
  );
  const updateHoles = useCallback(() => {
    const n = staleHoles.length;
    store.edit((d) => staleHoles.reduce((x, f) => updateHole(x, f.id, { offset: holeOffset }), d), n === 1 ? "Update 1 hole" : `Update ${n} holes`);
    say(`${n === 1 ? "1 printed hole now adds" : `${n} printed holes now add`} ${holeOffset} mm`);
  }, [staleHoles, holeOffset, store, say]);

  // Printer profiles (#180) and fitted cuts made at other gaps (#183).
  const printers = usePrinterProfiles(api, account);
  const fitsStale = useMemo(() => staleFits(doc, doc.print), [doc]);
  const pickProfile = useCallback(
    (id: string | null) => {
      const p = printers.profiles.find((x) => x.id === id);
      if (!p) return store.edit((d) => ({ ...d, print: { ...d.print, profile: undefined } }), "Use this model's own printer settings");
      store.edit((d) => ({ ...d, print: applyProfile(d.print ?? {}, p) }), `Use ${p.name}`);
      say(`Using ${p.name}`);
    },
    [printers.profiles, store, say],
  );
  const saveProfile = useCallback(
    (name: string) => {
      const p = profileFromSettings(newProfileId(), name, doc.print ?? {});
      printers.save(p);
      store.edit((d) => ({ ...d, print: { ...d.print, profile: p.id } }), `Save ${name}`);
      say(`Saved ${name} to your printers`);
    },
    [doc.print, printers, store, say],
  );
  const updateProfile = useCallback(() => {
    const cur = printers.profiles.find((x) => x.id === doc.print?.profile);
    if (!cur) return;
    printers.save(profileFromSettings(cur.id, cur.name, doc.print ?? {}));
    say(`Saved the changes to ${cur.name}`);
  }, [doc.print, printers, say]);
  const deleteProfile = useCallback(() => {
    const cur = printers.profiles.find((x) => x.id === doc.print?.profile);
    if (!cur) return;
    printers.remove(cur.id);
    store.edit((d) => ({ ...d, print: { ...d.print, profile: undefined } }), `Delete ${cur.name}`);
    say(`Deleted ${cur.name}. This model keeps its settings.`);
  }, [doc.print, printers, store, say]);
  const updateFitCuts = useCallback(() => {
    const n = fitsStale.length;
    store.edit((d) => updateFits(d, d.print), n === 1 ? "Update 1 fitted cut" : `Update ${n} fitted cuts`);
    say(n === 1 ? "1 fitted cut now uses the gaps set now" : `${n} fitted cuts now use the gaps set now`);
  }, [fitsStale, store, say]);

  // Mass (#174): worked out in the kernel once the model has links, again after each change to its bodies or print
  // settings. The pose doesn't change it, so it isn't part of the key.
  const [masses, setMasses] = useState<Map<string, BodyMass>>(new Map());
  const hasLinks = built.links.length > 0;
  const massDoc = useMemo(() => ({ ...doc, pose: undefined }), [doc.features, doc.looks, doc.print, doc.blobs, doc.name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!hasLinks) return setMasses(new Map());
    let pending: { cancel(): void } | null = null;
    const t = setTimeout(() => {
      const call = kernelCall("mass", { doc: massDoc, upTo: at });
      call?.then(
        (list) => setMasses(new Map(list.map((b) => [b.id, b]))),
        () => setMasses(new Map()),
      );
      pending = call;
    }, 400);
    return () => {
      clearTimeout(t);
      pending?.cancel();
    };
  }, [hasLinks, massDoc, at, kernelCall]);
  /** Each link's total, and Base's (bodies in no link), by link id ("" for Base). */
  const linkMass = useMemo(() => {
    const out = new Map<string, { name: string; props: MassProps }>();
    if (!hasLinks) return out;
    const of = (ids: string[]) => combineMass(ids.flatMap((id) => (masses.has(id) ? [masses.get(id)!] : [])));
    for (const l of built.links) out.set(l.id, { name: l.name, props: of(l.parts) });
    out.set("", { name: "Base", props: of(parts.filter((p) => !p.link).map((p) => p.id)) });
    return out;
  }, [hasLinks, masses, built.links, parts]);
  const [centresShown, setCentresShown] = useState(false);
  useEffect(() => {
    const list: [number, number, number][] = [];
    if (centresShown)
      for (const [id, l] of linkMass) {
        if (!(l.props.mass > 0)) continue;
        const m = poseOn && id ? linkMoves.get(id) : undefined;
        list.push(m ? mat4Apply(m, l.props.com) : l.props.com);
      }
    vp.ref.current?.engine()?.setCentres(list.length ? list : null);
  }, [centresShown, linkMass, poseOn, linkMoves, vp.ref]);
  const massInfo = useMemo(() => {
    if (!hasLinks || !selectedParts.length) return undefined;
    const linkIds = new Set(selectedParts.map((p) => p.link ?? ""));
    const one = selectedParts.length === 1 ? selectedParts[0]! : null;
    const body = one ? masses.get(one.id) : undefined;
    return {
      link: linkIds.size === 1 ? linkMass.get([...linkIds][0]!) : undefined,
      body,
      datasheet: one?.mass,
      onDatasheet:
        one && !one.hole
          ? (g: number | undefined) => store.edit((d) => setLook(d, [one.id], () => ({ mass: g })), g ? `Set ${one.name}'s mass` : `Clear ${one.name}'s mass`)
          : undefined,
    };
  }, [hasLinks, selectedParts, masses, linkMass, store]);

  // Clash check (#178): worked out in the kernel at the saved pose while it's on, again after each change.
  const [clashOn, setClashOn] = useState(false);
  const [clashOpts, setClashOpts] = useState<{ sameLink?: boolean; references?: boolean }>({});
  /** Which pose to check (#177): the one now (null), Home, or a named pose's id. */
  const [clashAt, setClashAt] = useState<string | null>(null);
  const [clashes, setClashes] = useState<Clash[] | null>(null);
  const [clashProgress, setClashProgress] = useState<number | null>(null);
  const clashCall = useRef<{ cancel(): void } | null>(null);
  useEffect(() => {
    setClashes(null);
    setClashProgress(null);
    if (!clashOn) return;
    let gone = false;
    const t = setTimeout(() => {
      setClashProgress(0);
      const named = clashAt === "home" ? { values: {} } : clashAt ? namedPoseValues(doc, clashAt) : null;
      const posed = named ? { ...doc, pose: named.values } : doc;
      const call = kernelCall("clashes", { doc: posed, upTo: at, ...clashOpts }, (f) => !gone && setClashProgress(f));
      clashCall.current = call;
      call?.then(
        (r) => !gone && setClashes(r),
        () => undefined,
      );
      void call?.finally(() => !gone && setClashProgress(null));
    }, 300);
    return () => {
      gone = true;
      clearTimeout(t);
      clashCall.current?.cancel();
      clashCall.current = null;
    };
  }, [clashOn, clashOpts, clashAt, doc, at, kernelCall]);
  const stopClashes = useCallback(() => {
    clashCall.current?.cancel();
    setClashOn(false);
    say("Stopped checking for clashes");
  }, [say]);
  useEscape(clashProgress !== null, stopClashes, ESC.tool);
  // While clashes show, the bodies in them stand out (overlaps red, touches warn) and the rest go faint; Esc puts it back.
  // Only while the list is in front of you: a selection or a closed panel puts the view back.
  const clashListShown = selection.length === 0 && (narrow ? propsOpen : !propsHidden);
  const clashView = useMemo(() => {
    if (!clashOn || !clashListShown || !clashes?.length) return null;
    const ids = (kind: Clash["kind"]) => new Set(clashes.filter((c) => c.kind === kind).flatMap((c) => [c.a, c.b]));
    return { overlap: ids("overlap"), touch: ids("touch") };
  }, [clashOn, clashListShown, clashes]);
  useEscape(!!clashView && clashProgress === null, stopClashes, ESC.tool);
  useEffect(() => vp.ref.current?.engine()?.setClashBoxes(clashView ? clashes : null), [clashView, clashes, vp.ref]);
  const showClash = useCallback((c: Clash) => vp.ref.current?.engine()?.fitBox(c.box.min, c.box.max), [vp.ref]);

  // Clash sweep (#179): the panel keeps its own state; the palette's command bumps `sweepStart` to run it.
  const [sweepStart, setSweepStart] = useState(0);

  // Mating faces (#184): worked out in the kernel while the fits check is on, again after each change.
  const [fitsCheck, setFitsCheck] = useState(false);
  const [mates, setMates] = useState<Mate[] | null>(null);
  useEffect(() => {
    setMates(null);
    if (!fitsCheck || !printOpen) return;
    let pending: { cancel(): void } | null = null;
    const t = setTimeout(() => {
      const call = kernelCall("mates", { doc, upTo: at });
      call?.then(setMates, () => setMates([]));
      pending = call;
    }, 300);
    return () => {
      clearTimeout(t);
      pending?.cancel();
    };
  }, [fitsCheck, printOpen, doc, at, kernelCall]);
  const fixFit = useCallback(
    (m: Mate, fit: FitId) => {
      const r = fixMate(live.current.doc, m, fit);
      if (typeof r === "string") return say(r, true);
      store.edit(() => r, `Make a ${gapFitOf(fit).name.toLowerCase()}`);
      say(`Made it a ${gapFitOf(fit).name.toLowerCase()}`);
    },
    [store, say],
  );

  const printPanel = (
    <Suspense fallback={null}>
      <PrintPanel
        settings={doc.print ?? {}}
        printer={printer}
        onChange={changePrint}
        showBed={showBed}
        onShowBed={setShowBed}
        fitProblem={fitProblem}
        hasModel={printBox !== null}
        onCentre={centreOnBed}
        weight={modelWeight}
        check={check}
        onCheck={setCheck}
        overhangAngle={overhangAngle}
        onOverhangAngle={setOverhangAngle}
        thinWall={thinLimit}
        onThinWall={setThinWall}
        areas={check === "none" ? [] : (checkResult?.areas ?? (check === "thin" && !printBodies.length ? [] : null))}
        onShowArea={showArea}
        suggestions={suggestions}
        onSuggestion={layDown}
        holeOffset={holeOffset}
        staleHoles={staleHoles.length}
        onUpdateHoles={updateHoles}
        onCalibrate={() => files.openSample("hole-calibration")}
        onCalibrateFits={() => files.openSample("fit-calibration")}
        profiles={printers.profiles}
        onPickProfile={pickProfile}
        onSaveProfile={saveProfile}
        onUpdateProfile={updateProfile}
        onDeleteProfile={deleteProfile}
        staleFits={fitsStale.length}
        fitsCheck={fitsCheck}
        onFitsCheck={setFitsCheck}
        mates={mates}
        partName={(id) => parts.find((x) => x.id === id)?.name ?? "A body"}
        onShowMate={(m) => vp.ref.current?.engine()?.fitBox(m.box.min, m.box.max)}
        onFixMate={fixFit}
        onUpdateFits={updateFitCuts}
      />
    </Suspense>
  );

  const featureMenu = (id: string): MenuEntry[] => {
    const i = doc.features.findIndex((f) => f.id === id);
    const f = doc.features[i];
    if (!f) return [];
    return [
      ...(f.type === "sketch" ? [{ id: "edit", label: "Edit sketch", icon: "sketch" as const, onSelect: () => sketch.edit(id) }] : []),
      ...(f.type === "sketch"
        ? [
            {
              id: "replane",
              label: "Redefine sketch plane",
              icon: "move" as const,
              onSelect: () => {
                // Pick against the model as it was before the sketch, so a face from a later step can't be chosen.
                const back = live.current.marker;
                setTool("select");
                moveMarker(i);
                sketch.redefine(id, () => setMarker(back));
              },
            },
            { id: "pcb-profile", label: "Use as PCB profile", icon: "pcb" as const, onSelect: () => shapeBoardFrom({ sketch: id }, f.name) },
            {
              id: "dxf",
              label: "Export as DXF",
              icon: "download" as const,
              disabled: !f.sketch.entities.some((e) => e.kind !== "point" && !e.construction) && !f.sketch.texts?.some((t) => !t.construction),
              onSelect: () => exportSketchDxf(f.sketch, f.name),
            },
          ]
        : []),
      ...(f.type === "sketch" && sketchBrokenLinks(doc, id).length
        ? [
            {
              id: "unlink",
              label: "Keep lost projections as lines",
              icon: "unlink" as const,
              onSelect: () => store.edit((d) => fixSketchLinks(d, id, "keep"), `Fix ${f.name}'s links`),
            },
            {
              id: "droplinks",
              label: "Delete lost projections",
              icon: "trash" as const,
              onSelect: () => store.edit((d) => fixSketchLinks(d, id, "delete"), `Fix ${f.name}'s links`),
            },
          ]
        : []),
      ...(f.type === "extrude"
        ? [
            {
              id: "edit",
              label: "Edit extrude",
              icon: "extrude" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("extrude");
                extrude.edit(id);
              },
            },
          ]
        : []),
      ...(f.type === "hole"
        ? [
            {
              id: "edit",
              label: "Edit hole",
              icon: "hole" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("hole");
                hole.edit(id);
              },
            },
          ]
        : []),
      ...(f.type === "pattern"
        ? [
            {
              id: "edit",
              label: `Edit ${f.kind === "mirror" ? "mirror" : "pattern"}`,
              icon: "distributeH" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("pattern");
                pattern.edit(id);
              },
            },
          ]
        : []),
      ...(f.type === "mount"
        ? [
            {
              id: "edit",
              label: "Edit mount",
              icon: "screw" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("mount");
                mount.edit(id);
              },
            },
          ]
        : []),
      ...(f.type === "decal"
        ? [
            {
              id: "edit",
              label: "Edit decal",
              icon: "image" as const,
              disabled: i >= at,
              onSelect: () => {
                setTool("decal");
                setDecalEdit(id);
              },
            },
          ]
        : []),
      ...(f.type === "gear"
        ? [
            {
              id: "edit",
              label: "Edit gear",
              icon: "gear" as const,
              disabled: i >= at,
              onSelect: () => {
                setTool("gear");
                setGearEdit({ id });
              },
            },
          ]
        : []),
      ...(f.type === "construct"
        ? [
            {
              id: "edit",
              label: `Edit ${f.name}`,
              icon: "plane" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("construct");
                construct.edit(id);
              },
            },
          ]
        : []),
      ...(f.type === "joint"
        ? [
            {
              id: "edit",
              label: "Edit joint",
              icon: "joint" as const,
              disabled: i >= at,
              onSelect: () => {
                setTool("joint");
                setJointEdit(id);
              },
            },
          ]
        : []),
      ...(f.type === "drive"
        ? [
            {
              id: "edit",
              label: f.kind === "together" ? "Edit motion link" : "Edit drive",
              icon: f.kind === "together" ? ("link" as const) : ("gear" as const),
              disabled: i >= at,
              onSelect: () => setDriveDialog({ editing: f }),
            },
          ]
        : []),
      ...(f.type === "split"
        ? [
            {
              id: "edit",
              label: "Edit split",
              icon: "split" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("split");
                setSplitEdit(id);
              },
            },
          ]
        : []),
      ...(f.type === "sweep"
        ? [
            {
              id: "edit",
              label: "Edit sweep",
              icon: "sweep" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("sweep");
                setSweepEdit(id);
              },
            },
          ]
        : []),
      ...(f.type === "loft"
        ? [
            {
              id: "edit",
              label: "Edit loft",
              icon: "loft" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("loft");
                setLoftEdit(id);
              },
            },
          ]
        : []),
      ...(f.type === "revolve"
        ? [
            {
              id: "edit",
              label: "Edit revolve",
              icon: "revolve" as const,
              disabled: i >= at,
              onSelect: () => {
                setEditingStep(id);
                setTool("revolve");
                revolve.edit(id);
              },
            },
          ]
        : []),
      {
        id: "earlier",
        label: "Move earlier",
        icon: "stepBack",
        disabled: i === 0 || !!moveProblem(doc, id, doc.features[i - 1]!.id),
        onSelect: () => moveFeature(id, doc.features[i - 1]!.id),
      },
      {
        id: "later",
        label: "Move later",
        icon: "stepForward",
        disabled: i === doc.features.length - 1 || !!moveProblem(doc, id, doc.features[i + 2]?.id ?? null),
        onSelect: () => moveFeature(id, doc.features[i + 2]?.id ?? null),
      },
      { id: "roll", label: "Roll to here", icon: "history", disabled: i + 1 === at, onSelect: () => moveMarker(i + 1) },
      {
        id: "rename",
        label: "Rename",
        icon: "pencil",
        onSelect: () => {
          showPanel("history");
          setFeatureRenameId(id);
        },
      },
      { id: "suppress", label: f.suppressed ? "Unsuppress" : "Suppress", icon: f.suppressed ? "eye" : "eyeOff", onSelect: () => suppressFeature(id) },
      { kind: "separator", id: "s1" },
      ...(pickedSteps.length > 1 && pickedSteps.includes(id)
        ? [
            {
              id: "delete-picked",
              label: `Delete ${pickedSteps.length} steps`,
              icon: "trash" as const,
              keys: "Del",
              danger: true,
              onSelect: () => deleteSteps(pickedSteps),
            },
          ]
        : [{ id: "delete", label: "Delete", icon: "trash" as const, danger: true, onSelect: () => deleteFeature(id) }]),
      {
        id: "delete-after",
        label: "Delete everything after this",
        icon: "trash",
        danger: true,
        disabled: i === doc.features.length - 1,
        onSelect: () =>
          deleteSteps(
            doc.features.slice(i + 1).map((x) => x.id),
            id,
          ),
      },
    ];
  };

  const startRecognise = (id: string) => {
    const p = parts.find((x) => x.id === id);
    if (!p) return;
    setTool("select");
    setSelection([id]);
    setRecognising({ id, name: p.name });
  };

  /** `face`: the face right-clicked in the 3D view, if any. */
  const partMenu = (ids: string[], face?: number): MenuEntry[] => {
    const chosen = parts.filter((p) => ids.includes(p.id));
    const allHidden = chosen.length > 0 && chosen.every((p) => p.hidden);
    return [
      { id: "rename", label: "Rename", icon: "pencil", keys: "F2", disabled: ids.length !== 1, onSelect: () => setRenameId(ids[0] ?? null) },
      { id: "duplicate", label: "Duplicate", icon: "copy", keys: formatCombo("mod+d"), onSelect: () => duplicate(ids) },
      {
        id: "mirror",
        label: "Mirror…",
        icon: "flipH",
        onSelect: () => {
          setSelection(ids);
          mirror();
        },
      },
      {
        id: "pattern",
        label: "Pattern…",
        icon: "distributeH",
        onSelect: () => {
          setSelection(ids);
          setTool("pattern");
        },
      },
      ...(ids.length > 1
        ? [
            { id: "group", label: "Group", icon: "combine" as const, keys: formatCombo("mod+g"), onSelect: () => group(ids) },
            {
              id: "combine",
              label: "Combine…",
              icon: "combine" as const,
              onSelect: () => {
                setSelection(ids);
                setTool("combine");
              },
            },
          ]
        : []),
      ...(ids.some((id) => groupOf(doc, id, at))
        ? [{ id: "ungroup", label: "Ungroup", icon: "unlink" as const, keys: formatCombo("shift+mod+g"), onSelect: () => ungroup(ids) }]
        : []),
      {
        id: "hole",
        label: chosen.length && chosen.every((p) => p.hole) ? "Make solid" : "Make a hole",
        icon: "hole",
        onSelect: () => toggleHole(ids),
      },
      ...(chosen.length === 1 && chosen[0]!.catalogue
        ? [{ id: "pocket", label: "Cut pocket", icon: "extrude" as const, onSelect: () => pocket(chosen[0]!.id) }]
        : []),
      ...(chosen.length === 1 && isBoardPart(chosen[0])
        ? [{ id: "opening", label: "Connector opening", icon: "extrude" as const, onSelect: () => opening(chosen[0]!.id) }]
        : []),
      ...(chosen.length === 1 && isSpur(chosen[0]!.id)
        ? [
            { id: "mate-gear", label: "Add mating gear", icon: "gear" as const, onSelect: () => mateGear(chosen[0]!.id) },
            { id: "add-rack", label: "Add rack", icon: "gear" as const, onSelect: () => addRackTo(chosen[0]!.id) },
          ]
        : []),
      ...(chosen.length === 2 && chosen.every((p) => gearOf(p.id)?.form === "gt2")
        ? [{ id: "fit-belt", label: "Fit a belt", icon: "gear" as const, onSelect: () => beltPicked(chosen.map((p) => p.id)) }]
        : []),
      ...(chosen.length === 2 && chosen.every((p) => isSpur(p.id))
        ? [{ id: "mesh-gears", label: "Mesh gears", icon: "gear" as const, onSelect: () => meshPicked(chosen.map((p) => p.id)) }]
        : []),
      ...(chosen.length === 1 && asImported(chosen[0]!)
        ? [{ id: "recognise", label: "Recognise features…", icon: "shapes" as const, onSelect: () => startRecognise(chosen[0]!.id) }]
        : []),
      ...(chosen.length === 1 && !chosen[0]!.pcb
        ? [
            {
              id: "pcb-profile",
              label: "Use as PCB profile",
              icon: "pcb" as const,
              onSelect: () => shapeBoardFrom({ body: chosen[0]!.id, face }, chosen[0]!.name),
            },
          ]
        : []),
      { id: "make-link", label: "New component", icon: "component", onSelect: () => makeLink(ids) },
      ...(ids.length > 1 ? [{ id: "make-rigid", label: "Rigid group", icon: "lock" as const, onSelect: () => makeRigid(ids) }] : []),
      ...(chosen.some((p) => p.link) ? [{ id: "select-link", label: "Select component", icon: "component" as const, onSelect: () => selectLink(ids) }] : []),
      {
        id: "reference",
        label: chosen.length && chosen.every((p) => p.reference) ? "Make printable" : "Make a reference",
        icon: "ghost",
        onSelect: () => toggleReference(ids),
      },
      {
        id: "hide",
        label: allHidden ? "Show" : "Hide",
        icon: allHidden ? "eye" : "eyeOff",
        keys: formatCombo("shift+h"),
        onSelect: () => toggle(ids, "hidden"),
      },
      ...isolateEntries(ids),
      {
        id: "export",
        label: "Export…",
        icon: "download",
        disabled: !chosen.length,
        onSelect: () => {
          setExportBodies({ ids: chosen.map((p) => p.id) });
          setExportOpen(true);
        },
      },
      { kind: "separator", id: "s1" },
      ...insertedModels(ids).map((f) => ({
        id: `remove-${f.id}`,
        label: `Remove ${f.name}`,
        icon: "trash" as const,
        danger: true,
        onSelect: () => removeModel(f.id),
      })),
      { id: "delete", label: "Delete", icon: "trash", keys: "Del", danger: true, onSelect: () => remove(ids) },
    ];
  };
  /** The inserted models the picked bodies came in with, each once. */
  const insertedModels = (ids: string[]) => [...new Set(ids.map((id) => modelOf(id)).filter((f): f is Feature => !!f))];

  // Help (#110): the same commands as the palette's Help group.
  const helpEntries: MenuEntry[] = [
    { id: "shortcuts", label: "Keyboard shortcuts", icon: "keyboard", keys: "?", onSelect: () => registry.run("help.shortcuts") },
    { id: "welcome", label: "Welcome", icon: "home", onSelect: () => registry.run("help.welcome") },
    { id: "tour", label: "Take the tour", icon: "info", onSelect: () => registry.run("help.tour") },
    { id: "tips", label: "Tips", icon: "bulb", onSelect: () => registry.run("help.tips") },
    { id: "learn", label: "Learn BetterCad", icon: "link", onSelect: () => registry.run("help.learn") },
    { id: "electronics", label: "Electronics guide", icon: "link", onSelect: () => window.open(ELECTRONICS_GUIDE_URL, "_blank", "noopener") },
    { kind: "separator", id: "s-help" },
    { id: "report", label: "Report a problem…", icon: "warning", onSelect: () => registry.run("help.report") },
    { id: "whatsNew", label: "What's new", icon: "star", onSelect: () => registry.run("help.whatsNew") },
    { id: "about", label: "About BetterCad", icon: "info", onSelect: () => registry.run("help.about") },
  ];
  const saveTip = files.cloud && account ? "Save to your account" : files.inPlace ? "Save" : "Save (downloads a file)";
  // The account entry sits by Save as, above the recent files: at the foot of a long menu it scrolled out of sight.
  const accountEntry: MenuEntry = account
    ? files.cloud
      ? { id: "disk", label: "Save a copy to disk", icon: "save", onSelect: () => void files.saveToDisk() }
      : { id: "cloud", label: "Save to your account…", icon: "cloud", onSelect: () => void files.saveCloud() }
    : accountsOn
      ? { id: "cloud", label: "Sign in to save to your account", icon: "cloud", onSelect: () => go("#/signin?next=%23%2F") }
      : { id: "cloud", label: "Accounts can't be reached here", icon: "cloudOff", disabled: true, onSelect: () => {} };
  const saveEntries: MenuEntry[] = [
    accountEntry,
    { id: "saveAs", label: "Save as…", icon: "save", keys: formatCombo("shift+mod+s"), onSelect: () => void saveAs() },
    { kind: "separator", id: "s-new" },
    { id: "new", label: "New model", icon: "plus", keys: formatCombo("mod+n"), onSelect: newModel },
    { id: "open", label: "Open…", icon: "folder", keys: formatCombo("mod+o"), onSelect: () => void open() },
    { id: "import", label: "Import STL, STEP or 3MF…", icon: "upload", onSelect: () => void open() },
    { id: "insert-file", label: "Insert a file as a component…", icon: "upload", onSelect: () => insertInput.current?.click() },
    { id: "import-reference", label: "Import as a reference…", icon: "ghost", onSelect: () => referenceInput.current?.click() },
  ];

  const selectionText =
    selectedParts.length === 0
      ? "Nothing selected."
      : selectedParts.length === 1
        ? `${selectedParts[0]!.name} selected.`
        : `${selectedParts.length} parts selected.`;
  /** A failed step's way out (#77): fix it where it can be fixed, or set it aside. */
  const shownStep = pickedStep ?? activeFeatureId;
  const problemId = shownStep && failed.has(shownStep) ? shownStep : null;
  const problem = problemId ? doc.features.find((f) => f.id === problemId) : undefined;
  const repick = (id: string) => {
    const i = store.get().features.findIndex((f) => f.id === id);
    const f = store.get().features[i];
    if (!f || (f.type !== "fillet" && f.type !== "chamfer" && f.type !== "shell" && f.type !== "offsetFace")) return;
    const back = live.current.marker;
    // A step that built keeps its picks: they number the edges of the body just before it, which has not changed.
    const keep = !failed.has(f.id) && f.refs.length > 0;
    moveMarker(i);
    setTool(f.type === "shell" || f.type === "offsetFace" ? f.type : "fillet");
    finish.repick(f, () => setMarker(back), keep);
    const name = parts.find((p) => p.id === f.part)?.name ?? "the body";
    const what = f.type === "shell" ? "faces to leave open" : f.type === "offsetFace" ? "faces to move" : "edges";
    say(keep ? `Change the ${what} or the size on ${name}, then press Enter` : `Pick the ${what} again on ${name}, then press Enter`);
  };
  /**
   * A double-click or double-tap on a timeline tile (#73): a sketch opens in sketch mode, a step with settings opens
   * its tool on the step, fillet, chamfer and shell open to pick again, and the rest select their parts for Properties.
   * A step past the marker is rolled forward to first, so it is built while you change it.
   */
  /** Edit in model from a drawing's size (#564): the step that sets it opens, and its sketch dimension for typing. */
  const editInModel = (feature: string, dimension?: string) => {
    const f = store.get().features.find((x) => x.id === feature);
    if (!f) return;
    editStep(f);
    if (dimension) sketch.setDimEdit(dimension);
  };
  const editStep = (f: Feature) => {
    const i = store.get().features.findIndex((x) => x.id === f.id);
    if (i < 0) return;
    if (f.type === "fillet" || f.type === "chamfer" || f.type === "shell" || f.type === "offsetFace") return repick(f.id);
    if (i >= at) moveMarker(i + 1);
    switch (f.type) {
      case "sketch":
        return sketch.edit(f.id);
      case "extrude":
      case "hole":
      case "coil":
      case "mount":
      case "revolve":
      case "pushpull": {
        setEditingStep(f.id);
        setTool(f.type);
        ({ extrude, hole, coil, mount, revolve, pushpull })[f.type].edit(f.id);
        return;
      }
      case "construct":
        setEditingStep(f.id);
        setTool("construct");
        return construct.edit(f.id);
      case "pattern":
        // Opens with its saved kind, counts, angle, axis and picks, to change them.
        setEditingStep(f.id);
        setTool("pattern");
        return pattern.edit(f.id);
      case "drive":
        return setDriveDialog({ editing: f });
      case "decal":
        setEditingStep(f.id);
        setTool("decal");
        return setDecalEdit(f.id);
      case "loft":
        setEditingStep(f.id);
        setTool("loft");
        return setLoftEdit(f.id);
      case "sweep":
        setEditingStep(f.id);
        setTool("sweep");
        return setSweepEdit(f.id);
      case "split":
        setEditingStep(f.id);
        setTool("split");
        return setSplitEdit(f.id);
      case "surface":
      case "thicken":
      case "extend":
        setEditingStep(f.id);
        // An unstitch has nothing to change, and a boundary fill is made again from its walls.
        if (f.type === "surface" && (f.how === "unstitch" || f.how === "fill")) return;
        setTool(f.type !== "surface" ? f.type : f.how === "patch" ? "patch" : f.how === "ruled" ? "ruled" : "offsetSurface");
        return setSurfaceEdit(f);
      case "joint":
        // Opens the joint's panel with every field: both components and their snaps, how it moves and lines up.
        setEditingStep(f.id);
        setTool("joint");
        return setJointEdit(f.id);
      case "add":
      case "move":
      case "resize": {
        pickStep(f);
        const later = store.get().features.length - i - 1;
        return say(
          later ? `Change ${f.name} in Properties. ${laterText(later, ["rebuilds", "rebuild"])} after it and may break.` : `Change ${f.name} in Properties.`,
        );
      }
      default:
        pickStep(f);
        return say(`${f.name} has no settings to change. Right-click it for more.`);
    }
  };
  const editEntry = problem ? featureMenu(problem.id).find((e) => e.id === "edit") : undefined;
  const problemBanner = problem && (
    <div className="bc-problem">
      <Banner
        tone="warn"
        action={
          <span className="bc-actions">
            {(problem.type === "fillet" || problem.type === "chamfer" || problem.type === "shell" || problem.type === "offsetFace") && (
              <Button size="dense" label="Re-pick" title="Pick the edges or faces again" onClick={() => repick(problem.id)} />
            )}
            {editEntry && "onSelect" in editEntry && <Button size="dense" label="Edit" onClick={() => editEntry.onSelect()} />}
            <Button size="dense" label={problem.suppressed ? "Unsuppress" : "Suppress"} onClick={() => suppressFeature(problem.id)} />
            <Button size="dense" variant="danger" label="Delete" onClick={() => deleteFeature(problem.id)} />
          </span>
        }
      >
        {problem.name}: {failed.get(problem.id)}
      </Banner>
    </div>
  );
  const problemCount = failed.size;
  /** The steps with a problem, in timeline order. */
  const problemSteps = doc.features.filter((f) => failed.has(f.id));
  const nextProblem = problemSteps[(problemSteps.findIndex((f) => f.id === problemId) + 1) % Math.max(1, problemSteps.length)];
  const problemsButton =
    problemCount > 0 && !sketch.editing && tool === "select" ? (
      <Button
        size="dense"
        icon="warning"
        label={`Rebuilt with ${problemCount === 1 ? "1 problem" : `${problemCount} problems`}`}
        title={nextProblem ? `Show ${nextProblem.name}: ${failed.get(nextProblem.id)}` : "Show the step with a problem"}
        onClick={() => {
          // Picks the step even when it has no parts left to select, so its tile lights and its banner says why.
          const f = nextProblem;
          if (!f) return;
          if (workIn && compSteps?.id === workIn && !compSteps.ids.includes(f.id)) setAllStepsFor(workIn);
          pickStep(f);
          setPropsOpen(true);
          setPropsHidden(false);
        }}
      />
    ) : null;

  // The schematic and the board say what to do on their own status strip.
  const helpText = eview
    ? ""
    : drawing
      ? "Drag to move the sheet, scroll to zoom. Double-click a title block field to fill it in. Esc goes back to the model."
      : render
        ? "Drag to turn the picture, right-drag to pan, scroll to zoom. Esc goes back to modelling."
        : sketch.help
          ? sketch.help
          : place.help
            ? place.help
            : extrude.help ||
                revolve.help ||
                loftHelp ||
                sweepHelp ||
                splitHelp ||
                surfaceHelp ||
                checkHelp ||
                pushpull.help ||
                hole.help ||
                coil.help ||
                mount.help ||
                (tool === "gear" && gearUiHelp) ||
                (tool === "decal" && decalUiHelp) ||
                (tool === "canvas" && canvasUiHelp) ||
                jointHelp ||
                pattern.help ||
                measure.help ||
                construct.help
              ? extrude.help ||
                revolve.help ||
                loftHelp ||
                sweepHelp ||
                splitHelp ||
                surfaceHelp ||
                checkHelp ||
                pushpull.help ||
                hole.help ||
                coil.help ||
                mount.help ||
                (tool === "gear" && gearUiHelp) ||
                (tool === "decal" && decalUiHelp) ||
                (tool === "canvas" && canvasUiHelp) ||
                jointHelp ||
                pattern.help ||
                measure.help ||
                construct.help
              : finish.help
                ? finish.help
                : vp.elementText
                  ? `${vp.elementText} Esc clears it.`
                  : tool === "select" && selectedParts.length
                    ? `${selectionText} Esc clears the selection.`
                    : activeTool.help;

  const onPropChange = (key: "position" | "size" | "rotation", axis: keyof Vec3, value: number) => {
    const ids = selection;
    const verb = key === "size" ? "Resize" : key === "rotation" ? "Turn" : "Move";
    record(
      (d, at) => changeParts(d, ids, key, { [axis]: value }, at),
      `${verb} ${selectedParts.length === 1 ? selectedParts[0]!.name : `${ids.length} parts`}`,
      `props:${ids.join(",")}:${key}.${axis}`,
    );
  };

  /** A size field's edit is done: keep the expression typed (#75) on the step that took the change, then seal it. */
  const onPropCommit = (key: "position" | "size" | "rotation", axis: keyof Vec3, _value: number, expression?: string) => {
    const ids = selection;
    const d = store.get();
    const type = key === "size" ? "resize" : "move";
    const f = [...d.features.slice(0, live.current.marker ?? d.features.length)]
      .reverse()
      .find((x) => x.type === type && x.parts.length === ids.length && ids.every((id) => x.parts.includes(id)));
    const path = `${key}.${axis}`;
    if (f && (expression || f.exprs?.[path])) {
      store.edit((x) => setExpr(x, f.id, path, expression), f.name, `props:${ids.join(",")}:${key}.${axis}`);
    }
    store.seal();
  };
  const scope = useMemo(() => paramScope(doc), [doc]);
  // Sketch sizes that use parameters re-solve when a parameter changes (#75), so the solver loads once there are any.
  const solverRef = useRef<Solver | null>(null);
  const hasParams = (doc.params?.length ?? 0) > 0;
  useEffect(() => {
    if (hasParams && !solverRef.current) void loadSolver().then((s) => (solverRef.current = s));
  }, [hasParams]);
  const relink = (d: ModelDoc, solver: Solver) =>
    relinkSketches(d, (sk) => {
      const r = solver.solve(sk);
      return r.status === "ok" || r.status === "redundant" ? r.sketch : null;
    });
  const changeParams = (fn: (d: ModelDoc) => ModelDoc, label: string) => {
    const solver = solverRef.current;
    if (solver) return store.edit((d) => relink(fn(d), solver), label);
    store.edit(fn, label);
    void loadSolver().then((sv) => {
      solverRef.current = sv;
      const d = store.get();
      if (relink(d, sv) !== d) store.edit((x) => relink(x, sv), label);
    });
  };
  const paramsDialog = paramsOpen && (
    <Suspense fallback={null}>
      <ParamsDialog
        onClose={() => setParamsOpen(false)}
        onEdit={(label, fn) => store.edit(fn, label)}
        doc={doc}
        onAdd={() => store.edit((d) => addParam(d), "Add a parameter")}
        onChange={(id, change) => changeParams((d) => updateParam(d, id, change), "Change a parameter")}
        onRemove={(id) => store.edit((d) => removeParam(d, id), "Delete a parameter")}
        onShowUses={(fids) => {
          if (fids[0]) setActiveFeature(fids[0]);
          const names = doc.features.filter((f) => fids.includes(f.id)).map((f) => f.name);
          if (names.length) say(`Used by ${names.join(", ")}`);
        }}
        say={say}
      />
    </Suspense>
  );

  if (inspect && inactive) {
    return (
      <Page title="Read-only model">
        <p>This model can&rsquo;t open. It may have been deleted for good, or your account isn&rsquo;t an admin.</p>
        <p>
          <a href="#/admin">Back to admin</a>
        </p>
      </Page>
    );
  }
  if (share && inactive) {
    return (
      <Page title="Shared model">
        <p>This link isn&rsquo;t active any more. Ask whoever sent it for a new one.</p>
        <p>
          <a href="#/">Open the editor</a>
        </p>
      </Page>
    );
  }

  return (
    <>
      <input
        ref={insertInput}
        type="file"
        hidden
        multiple
        accept=".stl,.step,.stp,.3mf,.f3d,.f3z"
        aria-label="Insert a file"
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          if (list.length) insertFiles(list);
        }}
      />
      <input
        ref={referenceInput}
        type="file"
        hidden
        multiple
        accept=".stl,.step,.stp,.3mf"
        aria-label="Import as a reference"
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          if (list.length)
            void importFiles(list, undefined, {
              call: kernel.call,
              record,
              say,
              select: setSelection,
              reference: true,
              progress: imports.setProgress,
              ready: imports.ready,
            });
        }}
      />
      <AppShell
        frame={
          frame && share ? (
            <header className="bc-frame-bar" data-floats="">
              <span className="bc-frame-name">{files.shared ? `${files.shared.name} by ${files.shared.owner}` : "Loading the model…"}</span>
              <a className="bc-frame-open" href={`/view/${encodeURIComponent(share)}`} target="_blank" rel="noopener">
                Open in BetterCad
              </a>
            </header>
          ) : undefined
        }
        topBar={
          <TopBar
            background={
              strip && (
                <Suspense fallback={null}>
                  <RenderWheel jobs={strip.jobs} onOpen={() => !render && openRender()} />
                </Suspense>
              )
            }
            paramsOpen={paramsOpen}
            onParams={() => setParamsOpen(!paramsOpen)}
            aiOpen={!!ai && aiShown}
            onAskAi={toggleAi}
            tool={tool}
            onArmTool={(id) => (id === "pattern" ? toolbarPattern(false) : armTool(id))}
            onConstruct={startConstruct}
            mirrorOn={mirrorOn}
            onMirror={() => toolbarPattern(true)}
            onNewComponent={() => makeLink([])}
            onInsertModel={() => setInsertOpen(true)}
            onModels={share ? undefined : () => setPickerOpen((o) => !o)}
            modelsOpen={pickerOpen}
            ribbon={
              ribbonOn
                ? (tab) => (
                    <Suspense fallback={null}>
                      <RibbonTools
                        tab={tab}
                        registry={registry}
                        tool={tool}
                        mirrorOn={mirrorOn}
                        panel={panel}
                        drawings={doc.drawings?.map((d) => ({ id: d.id, name: d.name }))}
                        onOpenDrawing={(id) => onDrawing("open", id)}
                      />
                    </Suspense>
                  )
                : undefined
            }
            drawingRibbon={
              ribbonOn && shownDrawing ? (
                <Suspense fallback={null}>
                  <DrawingRibbon readOnly={!!files.shared} {...drawingBar} />
                </Suspense>
              ) : undefined
            }
            renderRibbon={
              ribbonOn && render && !sketch.editing && !shownDrawing ? (
                <Suspense fallback={null}>
                  <RenderRibbon session={render} onAdd={files.shared || !strip ? undefined : () => renderCam.current && strip.add(render, renderCam.current)} />
                </Suspense>
              ) : undefined
            }
            onRender={files.shared ? undefined : () => openRender()}
            onLeaveRender={closeRender}
            onLeaveDrawing={() => setDrawing(null)}
            jigsaw={jigsaw}
            onLeaveJigsaw={onLeaveJigsaw}
            stages={
              jigsaw && !phone ? (
                <Suspense fallback={null}>
                  <JigsawStages design={doc.electronics} {...stageBoard} />
                </Suspense>
              ) : undefined
            }
            onLeaveElectronics={() => showView(null)}
            onElectronics={() => showView(eui.get().last, live.current.doc.electronics)}
            electronicsRibbon={
              ribbonOn && eview ? (
                <Suspense fallback={null}>
                  <ElectronicsRibbon readOnly={!!files.shared} />
                </Suspense>
              ) : undefined
            }
            sketchRibbon={
              ribbonOn && sketch.editing ? (
                <Suspense fallback={null}>
                  <SketchRibbon s={sketch} />
                </Suspense>
              ) : undefined
            }
            panel={panel}
            onPanel={showPanel}
            onSettings={() => setSettingsOpen(true)}
            canUndo={store.canUndo()}
            canRedo={store.canRedo()}
            undoLabel={store.undoLabel()}
            redoLabel={store.redoLabel()}
            onUndo={doUndo}
            onRedo={doRedo}
            saveEntries={saveEntries}
            recentEntries={files.recentEntries}
            onNewModel={newModel}
            saveTip={saveTip}
            // A run-out sign-in: Save logs in again, and the save that waits goes once you're back.
            onSave={() => void (files.cloud?.state === "signin" ? logInAgain(api, window.location.hash || "#/") : save())}
            helpEntries={helpEntries}
            phone={phone}
            account={account ? { name: account.name, admin: account.admin } : null}
            accountsOn={accountReady && accountsOn}
            cloud={files.cloud?.state ?? null}
            onHistory={() => setVersionsOpen(true)}
            onShare={files.cloud && !files.viewing ? () => setShareOpen(true) : undefined}
            shared={files.shared ? { owner: files.shared.owner, admin: files.shared.admin } : null}
            onOpenCopy={files.openCopy}
            onDownloadBcad={files.saveToDisk}
            onExport={() => setExportOpen(true)}
            onExportSteps={doc.features.length ? exportBuildSteps : undefined}
            onSendSteps={doc.features.length && !files.viewing ? () => setSendOpen(true) : undefined}
            sentTo={doc.kevsrobots?.title}
            onSignOut={signOut}
            onInstall={installable && !share ? installApp : undefined}
            onPalette={() => setPaletteOpen(true)}
            onMoreTools={ribbonOn || sketch.editing || shownDrawing || eview ? undefined : () => setMoreOpen(true)}
            theme={theme}
            onTheme={setTheme}
            onProps={() => registry.run("view.props")}
            propsOpen={narrow ? propsOpen : !propsHidden}
          />
        }
        status={
          <span className={cx("bc-status", status.bad && "bc-bad")} role={status.bad ? "alert" : "status"} aria-live={status.bad ? "assertive" : "polite"}>
            {status.text}
          </span>
        }
        toast={
          <>
            <div className="bc-toast-slot" role="status" aria-live="polite">
              {imports.progress && <ImportToast {...imports.progress} />}
              {toast && (
                <div key={toast.id} className="bc-toast">
                  {toast.text}
                </div>
              )}
            </div>
            {paramsDialog}
            {settingsOpen && (
              <Suspense fallback={null}>
                <SettingsDialog
                  onClose={() => setSettingsOpen(false)}
                  theme={theme}
                  onTheme={setTheme}
                  timelineShown={timelineShown}
                  onTimelineShown={setTimelineShown}
                  bedShown={showBed}
                  onBedShown={setShowBed}
                  orientWeights={orientWeights}
                  onOrientWeights={setOrientWeights}
                  account={accountsOn && account ? api : null}
                  canSignIn={accountReady && accountsOn}
                />
              </Suspense>
            )}
            {ai && !frame && (
              <Suspense fallback={null}>
                <AskAi
                  guest={jigsaw ? "Jigsaw" : undefined}
                  start={ai.start}
                  workspace={eview ? "electronics" : "model"}
                  onView={(view) => showView(view, store.get().electronics)}
                  getDoc={store.get}
                  apply={(fn, label, key) => store.edit(fn, label, key)}
                  seal={store.seal}
                  undoLabel={store.undoLabel}
                  undo={store.undo}
                  readOnly={store.isLocked()}
                  account={accountsOn && account ? api : null}
                  show={(ids) => {
                    setSelection(ids);
                    registry.run("view.fit");
                  }}
                  onClose={() => setAi(null)}
                  hidden={!aiShown}
                  onShow={() => setAiShown(true)}
                  say={say}
                />
              </Suspense>
            )}
            {welcome.open && (
              <Suspense fallback={null}>
                <WelcomeHost
                  welcome={welcome}
                  stageSeen={stage.dismiss}
                  files={files}
                  tour={tour.start}
                  whatsNew={whatsNew}
                  library={() => setPanel("library")}
                  sketch={() => armTool("sketch")}
                  describe={() => setAi({})}
                  board={() => startGuide(live.current.doc.electronics)}
                  open={open}
                  api={accountsOn ? api : null}
                  signedIn={!!account}
                  stage={STAGE}
                />
              </Suspense>
            )}
            {whatsNew.card && !frame && !welcome.open && (
              <Suspense fallback={null}>
                <WhatsNewCard fresh={whatsNew.fresh} onOpen={whatsNew.show} onDismiss={whatsNew.dismiss} />
              </Suspense>
            )}
            {stage.open && !emptyState && !frame && (
              <Suspense fallback={null}>
                <StageNotice onDismiss={stage.dismiss} />
              </Suspense>
            )}
            {/* Model tips are about modelling: they wait while the schematic or the board is up (#731). */}
            {tips.open && (tips.from === "help" || !eview) && (
              <Suspense fallback={null}>
                <TipsCard from={tips.from} onDismiss={tips.dismiss} />
              </Suspense>
            )}
          </>
        }
        leftLabel={panel ? PANEL_TITLES[panel] : undefined}
        pickerOpen={pickerOpen}
        picker={
          !share && pickerOpen ? (
            <aside className="bc-side bc-models-side" id="bc-models-side" aria-label="My models">
              <Suspense fallback={<p className="bc-note">Loading…</p>}>
                <ModelPicker
                  api={api}
                  signedIn={!!account}
                  current={files.cloud?.modelId}
                  onClose={() => setPickerOpen(false)}
                  onInsert={(m) => {
                    setTool("select");
                    place.place(m);
                  }}
                  onFiles={insertFiles}
                />
              </Suspense>
            </aside>
          ) : undefined
        }
        leftPanel={
          panel && (
            <LeftPanel
              printPanel={printPanel}
              robotPanel={
                <Suspense fallback={null}>
                  <CataloguePanel
                    placing={place.part?.id ?? null}
                    onPick={(p) => {
                      setTool("select");
                      place.start(p);
                    }}
                  />
                </Suspense>
              }
              panel={panel}
              doc={doc}
              parts={parts}
              selection={selection}
              onSelect={selectFromBrowser}
              onAdd={add}
              onToggle={(id, what) => toggle(selection.includes(id) ? selection : [id], what)}
              onRename={rename}
              onRenameModel={renameModel}
              readOnly={!!files.shared}
              onBack={() => showPanel("parts")}
              onReorder={(id, before) => store.edit((d) => reorderPart(d, id, before), "Reorder parts")}
              partMenu={partMenu}
              renameId={renameId}
              onRenameIdChange={setRenameId}
              sketches={browserSketches}
              links={built.components}
              activeComponent={workIn}
              onActivate={activate}
              onMoveInto={moveIn}
              joints={browserJoints}
              poses={posesProps}
              views={
                render
                  ? {
                      ...vp.namedViews,
                      // In the Render view the rows move the render's camera, and saved views can go on the strip.
                      rendering: !files.shared,
                      act: (act, id, name) =>
                        act === "strip"
                          ? strip?.addViews(
                              render,
                              (doc.views ?? []).filter((v) => !id || v.id === id),
                            )
                          : vp.namedViews.act(act, id, name),
                    }
                  : vp.namedViews
              }
              sections={{
                sections: vp.sectionList,
                section: vp.appliedSection,
                onApplySection: vp.sections.apply,
                onEditSection: (id) => {
                  vp.sections.edit(id);
                  setTool("section");
                },
                onRenameSection: vp.sections.rename,
                onDeleteSection: vp.sections.remove,
              }}
              origin={originShown}
              onOrigin={setOriginShown}
              onBodiesHidden={(ids, hidden, name) => setHidden(ids, hidden, "parts", name)}
              onSketchesHidden={(ids, hidden, name) => setHidden(ids, hidden, "sketches", name)}
              isolateMenu={isolateEntries}
              onBodiesGhost={ghostBodies}
              referenceMenu={referenceEntries}
              onExportBodies={(ids, name) => {
                setExportBodies({ ids, name });
                setExportOpen(true);
              }}
              componentMenu={(id) => {
                const f = doc.features.find((x) => x.id === id);
                if (f?.type === "link")
                  return [
                    { kind: "separator", id: "external-sep" },
                    {
                      id: "external",
                      label: "Make external…",
                      icon: "link",
                      onSelect: () => (live.current.marker === null ? setExternalId(id) : say("Roll the timeline to the end to make a component external")),
                    },
                  ];
                return f?.type === "model"
                  ? [
                      { kind: "separator", id: "remove-sep" },
                      { id: "remove", label: `Remove ${f.name}`, icon: "trash", danger: true, onSelect: () => removeModel(id) },
                    ]
                  : [];
              }}
              onBrowserPicked={setBrowserPicked}
              onRowPick={onRowPick}
              onSketchOn={sketch.startOnPlane}
              construct={browserConstruct}
              decals={browserDecals}
              canvases={{ list: doc.canvases?.map((c) => ({ id: c.id, name: c.name, hidden: c.hidden })), on: onCanvas }}
              drawings={{
                list: doc.drawings?.map((d) => ({ id: d.id, name: d.name, ...(d.id === drawing && drawingProblems ? { problems: drawingProblems } : {}) })),
                open: drawing,
                on: onDrawing,
                leave: () => setDrawing(null),
              }}
              electronics={
                doc.electronics || eview
                  ? {
                      summary: { parts: doc.electronics?.parts.length ?? 0, board: !!doc.electronics?.board, view: eview },
                      on: (v) => showView(v, doc.electronics),
                    }
                  : undefined
              }
              onSketchOnStep={sketch.startOnStep}
              features={doc.features}
              at={at}
              failed={failed}
              summary={summary}
              activeFeatureId={activeFeatureId}
              onSelectFeature={selectFeature}
              onRenameFeature={renameFeature}
              onReorderFeature={moveFeature}
              featureMenu={featureMenu}
              featureRenameId={featureRenameId}
              onFeatureRenameIdChange={setFeatureRenameId}
            />
          )
        }
        stageToolbar={
          sketch.editing ? (
            <Suspense fallback={null}>
              <SketchBars s={sketch} ribbon={ribbonOn} />
            </Suspense>
          ) : (
            <>
              {/* On the empty editor the recover notice sits above the start card instead, so the two never overlap. */}
              {!emptyState && files.banners}
              {eview ? null : shownDrawing ? (
                <Suspense fallback={null}>
                  <DrawingBar name={shownDrawing.name} readOnly={!!files.shared} ribbon={ribbonOn} {...drawingBar} />
                </Suspense>
              ) : render ? (
                <Suspense
                  fallback={
                    <div role="group" aria-label="Render options" className="bc-tools bc-armed">
                      <span className="bc-armed-note" role="status">
                        Loading the renderer…
                      </span>
                    </div>
                  }
                >
                  <RenderBar
                    session={render}
                    ribbon={ribbonOn && !files.shared}
                    onClose={closeRender}
                    onNote={(text) => say(text, false, true)}
                    onExportGltf={() => {
                      closeRender();
                      setExportFormat("glb");
                      setExportOpen(true);
                    }}
                  />
                </Suspense>
              ) : (
                activeTool.id !== "select" && (
                  <Suspense fallback={null}>
                    <StageBars tool={activeTool} onArmTool={armTool} vp={vp} picked={selection.length} component={wholeComponent} />
                  </Suspense>
                )
              )}
              {place.part && (
                <Suspense fallback={null}>
                  <PlaceBar x={place} />
                </Suspense>
              )}
              {tool === "sketch" && (
                <Suspense fallback={null}>
                  <SketchPickBar onCancel={() => setTool("select")} />
                </Suspense>
              )}
              {(tool === "extrude" || tool === "revolve") && (
                <Suspense fallback={null}>
                  {tool === "extrude" ? (
                    <ExtrudeBar x={extrude} parts={parts} scope={scope} error={extrude.feature ? failed.get(extrude.feature.id) : undefined} />
                  ) : (
                    <ExtrudeBar x={revolve} parts={parts} scope={scope} error={revolve.feature ? failed.get(revolve.feature.id) : undefined} />
                  )}
                </Suspense>
              )}
              {tool === "measure" && (
                <Suspense fallback={null}>
                  <MeasureBar m={measure} onDone={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "construct" && construct.info && (
                <Suspense fallback={null}>
                  <ConstructBar
                    x={construct}
                    scope={scope}
                    error={construct.session ? failed.get(construct.session.id) : undefined}
                    onCancel={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "loft" && (
                <Suspense fallback={null}>
                  <LoftTool
                    deps={{
                      store,
                      record,
                      doc,
                      sketches: built.sketches,
                      posed: posedSketches,
                      parts,
                      view: vp.ref,
                      onClose: () => setTool("select"),
                      surface: asSurface,
                      say,
                      theme: resolved,
                    }}
                    edit={loftEdit}
                    onEdited={loftEdited}
                    onHelp={setLoftHelp}
                    api={loftApi}
                    error={(id) => failed.get(id)}
                  />
                </Suspense>
              )}
              {surfaceTool && (
                <Suspense fallback={null}>
                  <SurfaceTool
                    deps={{
                      tool: surfaceTool,
                      record,
                      update: (fn, label) => store.edit(fn, label),
                      doc,
                      at,
                      parts,
                      meshes: kernel.bodies,
                      view: vp.ref,
                      onClose: () => setTool("select"),
                      say,
                    }}
                    call={kernel.call}
                    edit={surfaceEdit}
                    onEdited={surfaceEdited}
                    onHelp={setSurfaceHelp}
                    onShow={setSurfaceShow}
                    api={surfaceApi}
                  />
                </Suspense>
              )}
              {tool === "split" && (
                <Suspense fallback={null}>
                  <SplitTool
                    deps={{
                      store,
                      record,
                      doc,
                      parts,
                      isSurface: (id) => !!kernel.bodies.get(id)?.mesh.open,
                      view: vp.ref,
                      onClose: () => setTool("select"),
                      say,
                    }}
                    edit={splitEdit}
                    onEdited={splitEdited}
                    onHelp={setSplitHelp}
                    api={splitApi}
                    error={(id) => failed.get(id)}
                  />
                </Suspense>
              )}
              {tool === "sweep" && (
                <Suspense fallback={null}>
                  <SweepTool
                    deps={{
                      store,
                      record,
                      doc,
                      sketches: built.sketches,
                      posed: posedSketches,
                      parts,
                      view: vp.ref,
                      onClose: () => setTool("select"),
                      surface: asSurface,
                      say,
                      theme: resolved,
                    }}
                    edit={sweepEdit}
                    onEdited={sweepEdited}
                    onHelp={setSweepHelp}
                    api={sweepApi}
                    error={(id) => failed.get(id)}
                  />
                </Suspense>
              )}
              {tool === "joint" && (
                <Suspense fallback={null}>
                  <JointTool
                    deps={{
                      store,
                      record,
                      doc,
                      parts,
                      links: built.links,
                      joints: built.joints,
                      rigid: built.rigid,
                      view: vp.ref,
                      active: !sketch.editing,
                      onClose: () => setTool("select"),
                      say,
                      measure: kernel.measure,
                    }}
                    edit={jointEdit}
                    onEdited={jointEdited}
                    onState={setJointUi}
                    api={jointApi}
                    failed={failed}
                    scope={scope}
                    onCancel={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "tessellate" && (
                <Suspense fallback={null}>
                  <TessellateTool
                    parts={parts}
                    bodies={kernel.bodies}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    view={vp.ref}
                    record={record}
                    say={say}
                    onHelp={setReduceHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "meshScale" && (
                <Suspense fallback={null}>
                  <ScaleTool
                    parts={parts}
                    bodies={kernel.bodies}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    view={vp.ref}
                    record={record}
                    say={say}
                    onHelp={setReduceHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "remesh" && (
                <Suspense fallback={null}>
                  <RemeshTool
                    parts={parts}
                    bodies={kernel.bodies}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    view={vp.ref}
                    record={record}
                    say={say}
                    onHelp={setReduceHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "weld" && (
                <Suspense fallback={null}>
                  <WeldTool
                    parts={parts}
                    bodies={kernel.bodies}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    view={vp.ref}
                    record={record}
                    say={say}
                    onHelp={setReduceHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "smooth" && (
                <Suspense fallback={null}>
                  <SmoothTool
                    parts={parts}
                    bodies={kernel.bodies}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    view={vp.ref}
                    record={record}
                    say={say}
                    onHelp={setReduceHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "separate" && (
                <Suspense fallback={null}>
                  <SeparateTool
                    doc={doc}
                    at={at}
                    parts={parts}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    call={kernel.call}
                    view={vp.ref}
                    record={record}
                    say={say}
                    onHelp={setReduceHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "reduce" && (
                <Suspense fallback={null}>
                  <ReduceTool
                    parts={parts}
                    bodies={kernel.bodies}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    view={vp.ref}
                    record={record}
                    say={say}
                    onHelp={setReduceHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {tool === "zebra" && (
                <Suspense fallback={null}>
                  <ZebraTool onSkin={setZebraSkin} onClose={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "continuity" && (
                <Suspense fallback={null}>
                  <ContinuityTool bodies={printBodies} view={vp.ref} onClose={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "curvature" && (
                <Suspense fallback={null}>
                  <CurvatureTool bodies={printBodies} onValues={setDraftTint} onClose={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "draft" && (
                <Suspense fallback={null}>
                  <DraftTool bodies={printBodies} onValues={setDraftTint} onClose={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "checkGeometry" && (
                <Suspense fallback={null}>
                  <CheckTool
                    doc={doc}
                    at={at}
                    parts={parts}
                    first={parts.find((p) => selection.includes(p.id))?.id ?? null}
                    call={kernel.call}
                    view={vp.ref}
                    record={record}
                    onSkin={setZebraSkin}
                    onHelp={setCheckHelp}
                    onClose={() => setTool("select")}
                  />
                </Suspense>
              )}
              {recognising && tool === "select" && (
                <Suspense fallback={null}>
                  <RecogniseTool
                    key={recognising.id}
                    part={recognising}
                    doc={doc}
                    upTo={at}
                    parent={workIn ?? undefined}
                    call={kernel.call}
                    record={record}
                    say={say}
                    view={vp.ref}
                    select={setSelection}
                    okRef={recogniseOk}
                    onClose={() => setRecognising(null)}
                  />
                </Suspense>
              )}
              {tool === "gear" && (
                <Suspense fallback={null}>
                  <GearTool
                    deps={{ store, record, doc, view: vp.ref, active: true, onClose: () => setTool("select"), say }}
                    edit={gearEdit}
                    onEdited={gearEdited}
                    onHelp={setGearHelp}
                    api={gearApi}
                    error={(id) => failed.get(id)}
                  />
                </Suspense>
              )}
              {tool === "canvas" && !sketch.editing && (
                <Suspense fallback={null}>
                  <CanvasTool
                    deps={{ store, doc, construct: built.construct, view: vp.ref, onClose: () => setTool("select"), say }}
                    edit={canvasEdit}
                    onEdited={canvasEdited}
                    onHelp={setCanvasHelp}
                    api={canvasApi}
                  />
                </Suspense>
              )}
              {tool === "decal" && !sketch.editing && (
                <Suspense fallback={null}>
                  <DecalTool
                    deps={{ store, record, doc, meshes: kernel.bodies, view: vp.ref, active: true, onClose: () => setTool("select"), say }}
                    edit={decalEdit}
                    onEdited={decalEdited}
                    onHelp={setDecalHelp}
                    api={decalApi}
                    error={(id) => failed.get(id)}
                  />
                </Suspense>
              )}
              {(tool === "mount" || tool === "pattern") && (
                <Suspense fallback={null}>
                  {tool === "mount" ? (
                    <MountBar x={mount} error={mount.session ? failed.get(mount.session.id) : undefined} onCancel={() => setTool("select")} />
                  ) : (
                    <PatternBar x={pattern} error={pattern.session ? failed.get(pattern.session.id) : undefined} onCancel={() => setTool("select")} />
                  )}
                </Suspense>
              )}
              {tool === "hole" && (
                <Suspense fallback={null}>
                  <HoleBar x={hole} error={hole.session ? failed.get(hole.session.id) : undefined} onCancel={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "coil" && (
                <Suspense fallback={null}>
                  <CoilBar x={coil} error={coil.session ? failed.get(coil.session.id) : undefined} onCancel={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "pushpull" && (
                <Suspense fallback={null}>
                  <PushPullBar x={pushpull} error={pushpull.session ? failed.get(pushpull.session.id) : undefined} onCancel={() => setTool("select")} />
                </Suspense>
              )}
              {(tool === "fillet" || tool === "shell" || tool === "offsetFace") && (
                <Suspense fallback={null}>
                  <FinishBar f={finish} preview={finishPreview} onCancel={() => setTool("select")} />
                </Suspense>
              )}
              {tool === "combine" && (
                <Suspense fallback={null}>
                  <CombineBar
                    picked={selection.map((id) => parts.find((p) => p.id === id)).filter((p): p is (typeof parts)[number] => !!p)}
                    op={combineOp}
                    onOp={setCombineOp}
                    keepTools={keepTools}
                    onKeepTools={setKeepTools}
                    fit={combineFit}
                    onFit={setCombineFit}
                    tuned={doc.print?.fits}
                    onApply={() => combine(selection, combineOp, keepTools, combineFit)}
                    error={combineRequest ? combinePreview.error : null}
                    onCancel={() => setTool("select")}
                  />
                </Suspense>
              )}
            </>
          )
        }
        stage={
          <View3D
            ref={vp.ref}
            parts={viewParts}
            faded={faded}
            meshes={kernel.bodies}
            decals={allDecals}
            canvases={viewCanvases}
            engine={kernel.state}
            rebuilding={kernel.rebuilding}
            kernelPerf={kernelPerf}
            picks={finish.tool ? finish.picks : surfaceShow ? surfaceShow.picks : tool === "measure" ? measure.picks : vp.picks}
            matesOf={matesOf}
            preview={preview}
            filter={vp.filter}
            mode={vp.mode}
            style={vp.style}
            grid={vp.grid}
            colourCycle={vp.colourCycle}
            ortho={vp.ortho}
            view={vp.view}
            section={sketch.slice ?? vp.section}
            stats={vp.stats}
            description={`${parts.length} parts. ${vp.elementText || selectionText}`}
            onPick={sketch.editing ? NO_PICK : vp.onPick}
            onTransform={vp.onTransform}
            onTransforming={vp.onTransforming}
            onSection={vp.onSection}
            onBodyDrag={posing ? bodyDrag : undefined}
            onPoint={toolPick ? takePoint : undefined}
            onCamera={composedCamera}
            onMenu={(pick, at, face) => {
              if (sketch.editing) return setSketchMenuAt({ ids: sketch.menuAt(at), at });
              const body = pick && parts.some((p) => p.id === pick.body) ? pick.body : null;
              const ids = body ? (selection.includes(body) ? selection : [body]) : [];
              if (body) setSelection(ids);
              setViewMenuAt({ ids, at, ...(face?.kind === "face" && face.body === body ? { face: face.index } : {}) });
            }}
            onHome={vp.goHome}
            onFit={vp.fit}
            cubeMenu={cubeMenu}
            bed={showBed && !share ? { ...printer, label: bedLabel(printer) } : null}
            warn={offBed}
            clash={clashView}
            check={(tool === "draft" || tool === "curvature" ? draftTint : null) ?? checkResult?.values ?? null}
            skin={tool === "zebra" || tool === "checkGeometry" ? zebraSkin : null}
            originPlanes={{
              shown: sketch.editing ? [] : originShown.filter((x): x is WorldPlaneName => x.length === 2),
              chosen: sketch.editing ? null : planeOf(browserPicked ?? ""),
              point: !sketch.editing && (originShown.includes("point") || browserPicked === ROW.point),
            }}
            emptyHint={!emptyState && !sketch.editing && tool !== "sketch" && built.sketches.length === 0}
          >
            {sketch.sketch && (
              <Suspense fallback={null}>
                <SketchLabels s={sketch} />
              </Suspense>
            )}
            {jigsaw && phone && !eview && (
              <Suspense fallback={null}>
                <JigsawStages design={doc.electronics} floating {...stageBoard} />
              </Suspense>
            )}
            {eview && (
              <Suspense fallback={null}>
                <ElectronicsView
                  design={doc.electronics}
                  edit={editDesign}
                  readOnly={!!files.shared}
                  ribbon={ribbonOn}
                  registry={registry}
                  name={doc.name}
                  sketches={built.sketches}
                  model={{ bodies: kernel.bodies, picks: vp.elements, names: parts }}
                  inModel={doc.features.some((f) => f.type === "board")}
                  onAddBoard={() => store.edit((d) => addBoard(d), "Add the board to the model")}
                  onSample={(id) => files.openSample(id ?? "pico-servo-board")}
                  call={kernel.call}
                  onDescribe={(text) => setAi({ start: text })}
                  stagesOnTop={jigsaw && !phone}
                />
              </Suspense>
            )}
            {shownDrawing && (
              <Suspense fallback={null}>
                <DrawingPaper
                  drawing={shownDrawing}
                  readOnly={!!files.shared}
                  api={drawingApi}
                  doc={doc}
                  upTo={at}
                  call={viewCall}
                  tool={drawingTool}
                  onTool={setDrawingTool}
                  onSave={(f) => files.store.saveFiles([f]).then((saved) => saved?.names[0])}
                  say={say}
                  onProblems={setDrawingProblems}
                  sheetId={drawingSheet}
                  onSheetId={setDrawingSheet}
                  onDrawing={(change, label) => void drawingCode().then((m) => store.edit(...m.drawingEdit(shownDrawing, change, label)))}
                  onSheet={onDrawingSheet}
                  components={built.components}
                  pictures={{ meshes: kernel.bodies, parts, built, pose: doc.pose }}
                  onSelectView={setDrawingView}
                  onSelectSize={setDrawingSize}
                  onEditModel={files.shared ? undefined : editInModel}
                  bodies={parts}
                  onTitle={(field, value) => void drawingCode().then((m) => store.edit(...m.titleChange(shownDrawing, field, value)))}
                  onDecimals={(places) => void drawingCode().then((m) => store.edit(...m.decimalsChange(shownDrawing, places)))}
                />
              </Suspense>
            )}
            {render && (
              <Suspense fallback={null}>
                <RenderPicture
                  session={render}
                  bodies={renderBodies}
                  section={vp.section}
                  camera={renderCam.current ?? DEFAULT_CAMERA}
                  onCamera={onRenderCamera}
                  onSave={saveRender}
                  home={doc.home ?? null}
                  onSetHome={vp.setHomeTo}
                  onResetHome={vp.resetHome}
                  onSaveVideo={saveVideo}
                  onFilm={strip ? strip.jobs.film.bind(strip.jobs) : undefined}
                />
              </Suspense>
            )}
            {emptyState && !welcome.open && welcome.startOff && !welcome.closed && (
              <Suspense fallback={null}>
                <EmptyState
                  onShape={() => setPanel("library")}
                  onSketch={() => armTool("sketch")}
                  onDescribe={() => setAi({})}
                  onOpen={() => void open()}
                  onSample={(id) => files.openSample(id)}
                  notice={
                    <>
                      {files.banners}
                      {stage.open && (
                        <Suspense fallback={null}>
                          <StageNotice inline onDismiss={stage.dismiss} />
                        </Suspense>
                      )}
                    </>
                  }
                />
              </Suspense>
            )}
          </View3D>
        }
        timeline={
          render
            ? strip && (
                <Suspense fallback={null}>
                  <RenderStrip
                    jobs={strip.jobs}
                    shots={shots}
                    keyOf={strip.keyOf}
                    readOnly={!!files.shared}
                    onAdd={() => renderCam.current && strip.add(render, renderCam.current)}
                    onRerender={strip.render}
                    onUse={(s) => strip.use(render, s)}
                    onRecord={(s) => void strip.record(render, s)}
                    onChange={strip.change}
                    onDelete={strip.remove}
                    onSave={strip.save}
                    onMove={strip.move}
                  />
                </Suspense>
              )
            : timelineShown &&
              !eview && (
                <Timeline
                  features={doc.features}
                  at={at}
                  onMarker={moveMarker}
                  failed={failed}
                  activeId={pickedStep ?? activeFeatureId}
                  summary={summary}
                  onSelect={pickStep}
                  onPickMany={pickSteps}
                  pickedIds={pickedSteps}
                  warning={timelineWarning}
                  onReorder={moveFeature}
                  moveProblem={(id, beforeId) => moveProblem(doc, id, beforeId)}
                  onMenu={(f, p) => setFeatureMenuAt({ id: f.id, at: p })}
                  onEdit={editStep}
                  onHistory={() => showPanel(panel === "history" ? "parts" : "history")}
                  historyOpen={panel === "history"}
                  marked={marked}
                  bands={bands}
                  focus={
                    workIn && compSteps?.id === workIn
                      ? {
                          name: workInName,
                          ids: compSteps.ids,
                          only: allStepsFor !== workIn,
                          onToggle: () => setAllStepsFor(allStepsFor === workIn ? null : workIn),
                        }
                      : null
                  }
                  picking={
                    tool === "pattern" && pattern.of === "features" && !pattern.pickingPlane && !pattern.pickingAxis
                      ? {
                          can: (id) => pattern.mirrorable.some((m) => m.id === id),
                          picked: pattern.feature?.features ?? [],
                          onPick: (f) => pattern.toggleFeature(f.id),
                        }
                      : null
                  }
                />
              )
        }
        helpLine={
          problemsButton ? (
            <span className="bc-help-row">
              {problemsButton}
              <span>{helpText}</span>
            </span>
          ) : (
            helpText
          )
        }
        rightPanel={
          sketch.editing ? (
            <Suspense fallback={null}>
              <SketchPanel s={sketch} />
            </Suspense>
          ) : eview ? (
            <Suspense fallback={null}>
              <ElectronicsProps design={doc.electronics} edit={editDesign} readOnly={!!files.shared} />
            </Suspense>
          ) : shownDrawing && drawingSize && !files.shared ? (
            <Suspense fallback={null}>
              <SizeProps
                drawing={shownDrawing}
                sheet={shownDrawing.sheets.find((x) => x.id === drawingSheet) ?? shownDrawing.sheets[0]!}
                size={drawingSize}
                doc={doc}
                onSheet={onDrawingSheet}
                onEditModel={editInModel}
              />
            </Suspense>
          ) : shownDrawing && drawingView && !files.shared ? (
            <Suspense fallback={null}>
              <ViewProps
                sheet={shownDrawing.sheets.find((x) => x.id === drawingSheet) ?? shownDrawing.sheets[0]!}
                view={drawingView}
                onSheet={onDrawingSheet}
              />
            </Suspense>
          ) : (
            <>
              {problemBanner}
              <Suspense fallback={null}>
                <Properties
                  parts={selectedParts}
                  totalParts={parts.length}
                  onChange={onPropChange}
                  onCommit={onPropCommit}
                  scope={scope}
                  volumes={volumes}
                  sizes={sizes}
                  measures={measures}
                  print={doc.print}
                  allParts={parts}
                  onHole={() => toggleHole(selection)}
                  onReference={() => toggleReference(selection)}
                  onColour={(colour) =>
                    store.edit((d) => setLook(d, withTrackMates(d, selection), () => ({ colour })), colour ? "Set the colour" : "Clear the colour")
                  }
                  onFinish={(finish) => store.edit((d) => setLook(d, withTrackMates(d, selection), () => ({ finish })), "Set the finish")}
                  onFit={(c) =>
                    store.edit((d) => setLook(d, selection, () => ({ fit: c.fit ?? undefined, gap: c.fit ? undefined : c.gap || undefined })), "Set the fit")
                  }
                  mass={massInfo}
                  clashes={
                    parts.length > 1
                      ? {
                          on: clashOn,
                          onToggle: setClashOn,
                          sameLink: !!clashOpts.sameLink,
                          references: !!clashOpts.references,
                          onOptions: (change) => setClashOpts((o) => ({ ...o, ...change })),
                          poses: built.joints.length
                            ? [{ id: "home", name: "Home" }, ...(doc.poses ?? []).map((x) => ({ id: x.id, name: x.name }))]
                            : undefined,
                          at: doc.poses?.some((x) => x.id === clashAt) || clashAt === "home" ? clashAt : null,
                          onAt: setClashAt,
                          progress: clashProgress,
                          clashes,
                          nameOf: (id: string) => parts.find((p) => p.id === id)?.name ?? "A body",
                          onShow: showClash,
                          onStop: stopClashes,
                          sweep: built.joints.some(movable)
                            ? {
                                joints: built.joints
                                  .filter((j) => movable(j) && !built.drives.some((d) => d.driven === j.id))
                                  .map((j) => ({ id: j.id, name: j.name, kind: j.kind })),
                                run: (ask, progress) =>
                                  kernelCall("sweep", { doc: live.current.doc, upTo: at, references: clashOpts.references, ...ask }, progress),
                                model: doc.features,
                                start: sweepStart,
                                store,
                                onShow: (pose) => {
                                  setClashAt(null);
                                  setClashOn(true);
                                  setLivePose(store.isLocked() ? pose : null);
                                },
                                say,
                              }
                            : undefined,
                        }
                      : undefined
                  }
                  partJoints={{
                    components: built.components,
                    lit: litJoint,
                    onLight: setLitJoint,
                    onEdit: files.shared
                      ? undefined
                      : (id: string) => {
                          const f = store.get().features.find((x) => x.id === id);
                          if (f) editStep(f);
                        },
                    onLink:
                      files.shared || built.joints.filter(movable).length < 2
                        ? undefined
                        : (id: string) => {
                            // A joint already in a motion link opens that link; otherwise a new one led by this joint.
                            const f = store
                              .get()
                              .features.find(
                                (x): x is DriveFeature => x.type === "drive" && x.kind === "together" && [x.driver, x.driven, ...(x.more ?? [])].includes(id),
                              );
                            setDriveDialog(f ? { editing: f } : { together: true, lead: id });
                          },
                  }}
                  pose={
                    built.joints.length
                      ? {
                          joints: built.joints,
                          selected: built.joints.filter((j) => selectedParts.some((p) => p.link === j.child)),
                          pose: shownPose,
                          onChange: changePose,
                          onCommit: commitPose,
                          onHome: homeJoints,
                          drives: built.drives,
                          playing,
                          onPlay: play,
                          plays: trackDrivers,
                          nameOf: (id: string) => built.joints.find((j) => j.id === id)?.name ?? "another joint",
                          locked: doc.tools?.length ? [...new Set(doc.tools.flatMap((t) => t.locked ?? []))] : undefined,
                          onLock: doc.tools?.length
                            ? (id: string, on: boolean) => {
                                const ik = ikMaths.current;
                                if (ik) store.edit((d) => ik.lockJoint(d, id, on), on ? "Lock the joint" : "Unlock the joint");
                              }
                            : undefined,
                        }
                      : undefined
                  }
                />
              </Suspense>
            </>
          )
        }
        rightOpen={propsOpen}
        rightHidden={!narrow && propsHidden}
        onHideRight={() => (narrow ? setPropsOpen(false) : setPropsHidden(true))}
      />
      <span className="bc-sr-only" role="status" aria-live="polite">
        {selectionText} {tool === "select" ? "" : `${activeTool.label} tool armed.`}
      </span>
      {driveDialog && (
        <Suspense fallback={null}>
          <DriveDialog
            doc={doc}
            editing={driveDialog.editing}
            together={driveDialog.together}
            lead={driveDialog.lead}
            onDone={saveDrive}
            onCancel={() => setDriveDialog(null)}
          />
        </Suspense>
      )}
      {pendingSteps && (
        <Suspense fallback={null}>
          <DeleteStepsDialog
            doc={doc}
            ids={pendingSteps.ids}
            after={pendingSteps.after}
            onCancel={() => setPendingSteps(null)}
            onDelete={(all) => deleteStepsNow(pendingSteps.ids, all)}
          />
        </Suspense>
      )}
      {pendingDelete && (
        <Suspense fallback={null}>
          <DeleteStepDialog doc={doc} id={pendingDelete} onCancel={() => setPendingDelete(null)} onDelete={(all) => deleteNow(pendingDelete, all)} />
        </Suspense>
      )}
      {moreOpen && (
        <Suspense fallback={null}>
          <MoreTools
            registry={registry}
            tool={tool}
            mirrorOn={mirrorOn}
            panel={panel}
            drawings={doc.drawings?.map((d) => ({ id: d.id, name: d.name })) ?? []}
            onOpenDrawing={(id) => onDrawing("open", id)}
            onFind={() => setPaletteOpen(true)}
            onClose={() => setMoreOpen(false)}
          />
        </Suspense>
      )}
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette open onClose={() => setPaletteOpen(false)} commands={commands} isEnabled={isEnabled} run={(id) => registry.run(id)} />
        </Suspense>
      )}
      <ContextMenu
        at={featureMenuAt?.at ?? null}
        onClose={() => setFeatureMenuAt(null)}
        label="Step actions"
        title={doc.features.find((f) => f.id === featureMenuAt?.id)?.name}
        entries={featureMenuAt ? featureMenu(featureMenuAt.id) : []}
      />
      <ContextMenu
        at={sketch.editing ? (sketchMenuAt?.at ?? null) : null}
        onClose={() => setSketchMenuAt(null)}
        label="Sketch actions"
        title="Sketch"
        entries={(sketchMenuAt
          ? [
              "sketch.removeDuplicates",
              ...(sketchMenuAt.ids.length ? ["sketch.construction", "sketch.delete"] : []),
              ...(sketch.sketch && sketchMenuAt.ids.length && sketch.patternOf(sketchMenuAt.ids) ? ["sketch.editPattern"] : []),
            ]
          : []
        ).flatMap((id) => {
          const c = commands.find((x) => x.id === id);
          return c ? [{ id, label: c.label, icon: c.icon, keys: c.keys && formatCombo(c.keys[0]!), onSelect: () => registry.run(id) }] : [];
        })}
      />
      <ContextMenu
        at={viewMenuAt?.at ?? null}
        onClose={() => setViewMenuAt(null)}
        label={viewMenuAt?.ids.length ? "Part actions" : "View actions"}
        title={
          !viewMenuAt?.ids.length ? "View" : viewMenuAt.ids.length > 1 ? `${viewMenuAt.ids.length} parts` : parts.find((p) => p.id === viewMenuAt.ids[0])?.name
        }
        entries={!viewMenuAt ? [] : viewMenuAt.ids.length ? partMenu(viewMenuAt.ids, viewMenuAt.face) : cubeMenu}
      />
      {vp.namingDialog}
      {files.dialog}
      {dropZone}
      {tour.card}
      {crash && !report && (
        <div className="bc-crash">
          <Banner
            tone="danger"
            action={
              <span className="bc-actions">
                <Button
                  size="dense"
                  label="Report this"
                  onClick={() => {
                    setReport({ prefill: lastError() ?? crash.message });
                    setCrash(null);
                  }}
                />
                <Button size="dense" label="Dismiss" onClick={() => setCrash(null)} />
              </span>
            }
          >
            Something went wrong: {crash.message}
          </Banner>
        </div>
      )}
      {report !== null && (
        <Suspense fallback={null}>
          <ReportDialog
            open
            prefill={report.prefill}
            onClose={() => setReport(null)}
            model={() => (store.get().features.length ? saveBcad(store.get()) : null)}
            info={() => ({ app: APP_VERSION, error: lastError(), actions: actionLog.list() })}
            say={say}
          />
        </Suspense>
      )}
      {sheetCard && (
        <Suspense fallback={null}>
          <SheetCard
            sheet={sheetCard === "settings" ? (shownDrawing?.sheets.find((s) => s.id === drawingSheet) ?? shownDrawing?.sheets[0]) : undefined}
            drawing={shownDrawing}
            api={api}
            signedIn={!!account}
            onCancel={() => setSheetCard(null)}
            onDone={sheetChosen}
          />
        </Suspense>
      )}
      {exportOpen && (
        <Suspense fallback={null}>
          <ExportDialog
            open={exportOpen}
            format={exportFormat}
            onClose={() => {
              setExportOpen(false);
              setExportFormat(undefined);
              setExportBodies(null);
            }}
            bodies={exportBodies?.ids}
            name={exportBodies?.name}
            onExported={tour.onExported}
            printer={printer.id === "custom" ? "your printer" : `a ${printer.name}`}
            fitProblem={fitProblem}
            doc={doc}
            upTo={at}
            parts={parts}
            selection={selection}
            call={kernel.call}
            files={files.store}
            say={say}
            onGroup={(ids) => group(ids)}
            gaps={parts
              .filter((x) => {
                // A surface is drawn open; an imported mesh with gaps is not, but it holds no solid.
                const b = kernel.bodies.get(x.id);
                return !!b && (!!b.mesh.open || b.measure.solids === 0);
              })
              .map((x) => x.id)}
            onCheck={(id) => {
              setExportOpen(false);
              setExportFormat(undefined);
              setExportBodies(null);
              setSelection([id]);
              setTool("checkGeometry");
            }}
          />
        </Suspense>
      )}
      {insertOpen && (
        <Suspense fallback={null}>
          <InsertModelDialog
            api={api}
            signedIn={!!account}
            current={files.cloud?.modelId}
            onCancel={() => setInsertOpen(false)}
            onPick={(m) => {
              setInsertOpen(false);
              setTool("select");
              place.place(m);
            }}
            onFiles={(list) => {
              setInsertOpen(false);
              insertFiles(list);
            }}
          />
        </Suspense>
      )}
      {externalId && (
        <Suspense fallback={null}>
          <MakeExternalDialog
            api={api}
            id={externalId}
            store={store}
            signedIn={!!account}
            signinUrl={accountsOn ? `#/signin?next=${encodeURIComponent(window.location.hash || "#/")}` : undefined}
            modelId={files.shared ? undefined : files.cloud?.modelId}
            files={files.store}
            say={say}
            onClose={() => setExternalId(null)}
          />
        </Suspense>
      )}
      {versionsOpen && files.cloud && (
        <Suspense fallback={null}>
          <Versions
            api={api}
            modelId={files.cloud.modelId}
            name={doc.name}
            viewing={files.viewing?.number ?? null}
            onPreview={(n) => void files.previewVersion(n)}
            onClose={() => setVersionsOpen(false)}
            say={say}
          />
        </Suspense>
      )}
      {sendOpen && (
        <Suspense fallback={null}>
          <SendDialog
            doc={doc}
            upTo={at}
            call={kernel.call}
            signedIn={!!account}
            signinUrl={accountsOn ? `#/signin?next=${encodeURIComponent(window.location.hash || "#/")}` : undefined}
            modelUrl={files.cloud ? `${window.location.origin}/#/edit/${files.cloud.modelId}` : undefined}
            onLinked={(link) => store.edit((d) => ({ ...d, kevsrobots: link }), "Link to kevsrobots project")}
            onClose={() => setSendOpen(false)}
            say={say}
          />
        </Suspense>
      )}
      {shareOpen && files.cloud && (
        <Suspense fallback={null}>
          <ShareDialog api={api} modelId={files.cloud.modelId} name={doc.name} onClose={() => setShareOpen(false)} say={say} />
        </Suspense>
      )}
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsDialog open onClose={() => setShortcutsOpen(false)} commands={commands} />
        </Suspense>
      )}
      {aboutOpen && (
        <Suspense fallback={null}>
          <AboutDialog open onClose={() => setAboutOpen(false)} />
        </Suspense>
      )}
      {whatsNew.open && (
        <Suspense fallback={null}>
          <WhatsNewDialog fresh={whatsNew.fresh} onClose={whatsNew.close} />
        </Suspense>
      )}
      <TooltipLayer />
    </>
  );
}
