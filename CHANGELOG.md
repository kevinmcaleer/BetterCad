# Changelog

BetterCad follows [semantic versioning](https://semver.org). Each release's image is on GHCR as
`ghcr.io/kevinmcaleer/bettercad:<version>`.

## Unreleased: v1.0.0

The first public release: free CAD for 3D printing in your browser.

### Modelling

- Sketches with constraints and dimensions, solved by planegcs: lines, arcs, circles, rectangles and polygons, with
  expressions such as `20 / 2` or `width * 2` in any dimension (#5). Parameter names are offered as you type, and a
  sketch re-solves when a parameter it uses changes (#75).
- Text in sketches: click to place it, then set the words, font (six bundled open-licence fonts), height, rotation,
  letter and line spacing with a live preview. Letters are closed shapes with their holes, so text extrudes, cuts and
  embosses; one click picks the whole text, and changing the words later reshapes the extrude.
- Extrude, push and pull, revolve, fillet, chamfer and shell, on OpenCascade running in a Web Worker (#4, #6).
- Shapes (box, cylinder, sphere, cone, torus, wedge), moving and turning parts, and join, cut and intersect (#6).
- Mirror bodies across a plane, or copy them in rows and columns or round an axis, as separate bodies or joined into
  one (#69).
- Holes sized for printing: screw sizes, clearance, tap and heat-set insert fits, a printer hole offset and a
  calibration coupon (#11).
- A parametric timeline: edit any earlier step, roll back, and drive the model from named parameters (#7).

### Viewing

- A view cube with turn arrows, Go home, Set as home view and Sit on floor; named views (Home, Front, Side, Top and your
  own) in the browser; section views and saved section analyses; line art; and selection of faces, edges and bodies (#3).
- Light, Dark and Holoroom themes, every text pair at 4.5:1 or better (#2).
- The 3D view fills the window: the top bar along the top edge, and panels, tool bars and timeline floating over it.
  Fit frames the model in the space they leave clear. On a wide screen with a mouse the tools sit on a ribbon (Model,
  Assemble, Inspect, Drawing, Render and Electronics tabs) with colour icons; phones and tablets get a compact bar and
  More tools.
- A browser, the way Fusion's works: the model at the top, then its origin planes, bodies, sketches and joints in
  folders, each with an eye to show or hide it and a click to select it. Right-click an origin plane to sketch on it.

### Files and accounts

- The `.bcad` format, STL, 3MF and STEP export, and STL, 3MF and STEP import (#8).
- GLB and glTF export for Blender and web viewers: metres, Y up, a named node and a material per body (#195).
- A colour and a finish (Matte PLA, Glossy PETG, Silk, Metal, Rubber) per body, shown in the view and carried into glTF (#196).
- A Render button (Shift+R): a path-traced picture that clears over a few seconds, with Studio, Daylight and Workbench lighting, a Paper (clay) style, and Save image at view size, twice the size or 3840 × 2160 (#197).
  Save image at view size saves the picture already rendered, and the save picker opens straight away at every
  size. A slow render (a tablet, say) gets a short note in the top-right toast instead of a warning banner over the
  picture, and you can still save it. The render has its own view cube, so you can turn the picture with it.
- Optional accounts with your kevsrobots.com login: save to your account with version history, share a view-only
  link, and My models with folders, projects, model peek, upload and bulk moves (#9, #271). Suggest a shared model
  for the community and it shows on everyone's welcome card once approved.
- A File menu with Save, New, Open, Share, Versions, Export, Build steps and Send to kevsrobots, and a New button
  beside it.
- Works offline as an installable app; the first-run tour and samples, including the phone stand (#10).

### Assemblies and robots

- Components, joints with snap points, motion links, rigid groups, named poses and a robot arm you drag by its tool
  point; URDF export (#164 to #172, #382).
- Insert one of your models, or a STEP, 3MF or STL file, as a component; linked models show an Update badge when
  the saved model changes, and Make external saves a component as its own model (#480).
- Gears, racks and pulleys, tracks wrapped round wheels, robot parts to design round, and clash checks (#167, #168).

### Drawings

- 2D drawings that live in the model and follow it: base, projected, section, detail, broken and exploded views;
  dimensions, Auto dimension and Arrange dimensions; centre marks, notes, tolerances, parts lists and balloons; your
  own title block and templates; several sheets; export as PDF, SVG, DXF or PNG (#555). See docs/drawings.md.

### Render

- A Render tab with a background film strip that updates when you save, Draw on (a neon edge-trace build-up) and
  camera moves, saved as MP4 or WebM videos, and a Transparent background. See docs/render.md.

### Electronics

- An electronics workspace: schematics on several sheets, circuit blocks, a PCB with autoroute, pours, curved
  tracks and length matching, the board in 3D beside your printed parts, rules checks, simulation, KiCad and Eagle
  import, KiCad export and the files to order a board (#606, #727, #765). See docs/electronics-guide.md.

### Ask AI

- Describe a part, with a photo or sketch if you like, and Ask AI builds it as normal timeline steps, showing its
  plan first. It uses your own Claude, ChatGPT or Gemini key, straight from your browser; signed in, the key can be
  kept encrypted with your account. Settings opens as a dialog with an Ask AI part. See docs/ask-ai.md.

### Getting started

- A welcome card with ways to start, Make your first part, the samples, your recent models, community models and
  what's new; a tips card; and an "in alpha" note on the first visit.

### Printing

- Overhang and thin-wall checks, orientation suggestions and "Lay it on the bed" (#11).

### Quality and launch

- Kernel, sketch and timeline goldens, a nightly run of every sample and fixture, end-to-end journeys and
  screenshot tests (#106, #107).
- Performance budgets in CI for the bundle, the WASM, the kernel and the viewport, and a Lighthouse check (#108).
- Report a problem from the Help menu or the crash banner (#109).
- A Help menu with keyboard shortcuts, the tour, tips, the welcome card, What's new, the Learn BetterCad course, the
  Electronics guide and About (#110). Each change people would notice adds a release note to What's new.
- Privacy and terms pages, page-count analytics with no cookies or personal data, and a generated list of every
  runtime dependency's licence (#111).
