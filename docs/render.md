# Render

The Render view makes a lifelike picture of your model: path-traced, so light bounces and shadows soften the way a
photo's do. It can also make short videos: a camera move round the model, or **Draw on**, where glowing lines trace
the model's edges before it fills in. The code is in `web/src/render/` and loads the first time you open the view.

## Open it

- The **Render** tab on the ribbon, **Render** on the Model tab's Inspect group, or **Shift+R**.
- On phones and tablets, Render is in More tools.

Press **Play** to start the picture; it clears over a few seconds. The quality bar shows how far it has got through
Good, Better and Best, and **Stop** holds it where it is. Play's drop-down picks what it does: **Image** (the
picture), **Video preview** (plays Draw on or the camera move live) or **Video render** (path-traces every frame of
the camera move and saves the video). Drag to turn the camera, and use the Render view's own
view cube, Go home and named views as in the model.

## Setting the scene

Everything is on the Render tab (or the Render options card on a narrow screen):

| Option | Choices |
| --- | --- |
| Lighting | Studio, Daylight, Workbench, Lightbox |
| Background | Lightbox, Grey table, Workbench, Holoroom, Replicator (a bright floor with a grey grid), Black, Transparent |
| Depth of field | All sharp, Soft focus (the background softly blurred), Shallow focus (only the middle of the model sharp) |
| Surface | Colours (each part's colour and finish) or Paper (every part matte white, to show the shape) |
| Quality | Good, Better or Best: more samples, a cleaner picture, a longer wait |

Each body's colour and finish (Matte PLA, Glossy PETG, Silk, Metal, Rubber (TPU)) are set in the properties panel when
the body is selected, and the render uses them.

## Saving a picture

**Save image** saves at the view's size (the picture already rendered), twice the view size, or 3840 × 2160. On the
Transparent background the picture keeps a see-through background.

## The film strip

**Add to strip** keeps the shot and renders it in the background while you go back to modelling. A wheel on the top
bar shows how far the strip has got. Each shot renders again when you save the model, unless you turn **Update when
I save** off in the strip's menu. Shots can be named views, and an animation can sit on the strip as a clip.

## Videos

Under **Animate**:

- **Draw on**: embers trace every edge in neon, each face shows as a ghost once its edges are drawn, and the model
  fades in solid at the end. Pick the length (Quick 5 s, Normal 10 s or Slow 20 s) and the colour.
- **Camera move**: Orbit, Speed ramp orbit, Rising sweep, Crane down or Push in, all centred on the middle of the
  model. Play a move on its own or with Draw on.

**Play** in Video preview mode plays it. **Save video** plays it from the start and records it as an MP4, or a WebM
on the Transparent background, which keeps it see-through. **Video render** path-traces each frame of a camera move
for a cleaner, slower video. Progress bars show the frames and the video as they are made, and Stop ends
it at once.

## Other exports

**Export glTF** saves the scene for Blender or a web viewer: metres, Y up, a named node and a material per body. GLB
and glTF are also in File → Export….
