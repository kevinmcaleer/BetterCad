---
title: Make a drawing
course: Learn BetterCad
lesson: 15
minutes: 10
start: samples/bracket.bcad
answer: samples/bracket.bcad
---

# Make a drawing

You will make a drawing of the bracket sample: a sheet with its front, top and side views, sizes on every edge that
matters, centre marks on its holes and a title block, saved as a PDF you could send to a workshop or a friend. It
takes about 10 minutes.

The steps are written for the lesson player (#239): each `##` heading is a step, `bettercad:` links open a tool, and
the comment under a step says how the player knows it is done. Until the player is built, read it as a page and
follow along in the app.

## Open the bracket

Open Help, choose Welcome, and pick the Bracket sample. It opens as a new model: an L bracket 30 mm wide with a 4.5 mm
hole in each leg for an M4 screw, driven by parameters you can change in Parameters.

<!-- done: sample bracket -->

## Start a drawing

Choose the [Drawing](bettercad:tab/drawing) tab, then [New drawing](bettercad:tool/drawing.new). You can also
right-click Drawings in the browser. Pick A4 and choose Create. The sheet opens in place of the 3D view, with a
border and a title block at the bottom right.

An A4 sheet starts to ISO: first angle projection, sizes written along their lines.

<!-- done: drawing -->

## Place the views

Press B for [Base view](bettercad:tool/drawing.baseView). The card asks what the view shows (the whole model), which
way it looks (Front) and the scale (Fit). Click the left half of the sheet to place it.

Press P for [Projected view](bettercad:tool/drawing.projectedView). Move the pointer above or below the front view
and click to place the top view, then beside it and click for the side view. Each lines up with the front view and
moves with it. Press Esc when you have three.

<!-- done: views 3 -->

## Add the sizes

Choose [Auto dimension](bettercad:tool/drawing.autoDimension). It works out every size the views could show and
puts the most useful first: the overall sizes, where the holes are, how big they are. The sheet shows the result as
you change the card. Leave How many sizes in the middle and choose OK.

Each size is shown once: a length one view already gives is left out of the others.

<!-- done: dimensions -->

## Tidy and mark

Right-click the front view and choose [Arrange dimensions](bettercad:tool/drawing.arrange). The shortest size goes
nearest the part and the overall size outermost.

Press C for [Centre mark](bettercad:tool/drawing.centreMark) and click a hole in a view where you see it as a circle.
A cross marks its centre.

To add a size by hand, press D for [Dimension](bettercad:tool/drawing.dimension), click an edge and click where the
size goes.

<!-- done: centre marks -->

## Fill in the title block

Double-click the title field in the title block and type "Bracket". Double-click Created by and type your name.

<!-- done: title -->

## Change the model

Choose the Model tab to go back to the model. Open Parameters and change width from 30 to 40. Go back to the
drawing: click it under Drawings in the browser. The views have redrawn and the sizes read the new width.

<!-- done: parameter width -->

## Export it

Choose [Export drawing](bettercad:tool/drawing.export), pick PDF and choose Export. Exports are black on white,
whatever your theme. DXF is there for a laser cutter or another CAD tool, and Print opens your printer with the page
size set.

<!-- done: export pdf -->

## What you learned

- A drawing lives in the model file and follows the model when it changes.
- A base view, then projected views lined up with it.
- Auto dimension does most of the sizing; Arrange dimensions tidies it.
- The title block is typed on the sheet.

Next, try Drawing of every part on a model with several bodies: it makes a page for each, with its views laid out.
[Drawings](../drawings.md) has sections, details, parts lists and your own templates.
