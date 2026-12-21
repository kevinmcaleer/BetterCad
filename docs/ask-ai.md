# Ask AI

Describe a part in words, add a photo or a sketch if you like, and Ask AI builds it in the open model. What it makes
is ordinary timeline steps (Box 1, Move 2, Group 1…), so you can edit, scrub, reorder and undo them like your own. It
is not a script and not a mesh.

The code is in `web/src/ai/` and loads the first time you open Ask AI, so none of it is in the shell.

## Open it

- **Ask AI** on the top bar, or **Ctrl+I** (⌘I on a Mac). On a phone it is in the account menu.
- Ctrl+K and type "ai" finds it too.

## Your own key

Ask AI uses your own AI account, the way Snakie does. Pick **Claude**, **ChatGPT** or **Gemini**, then a model, and
paste your API key. The setup links to where each AI makes keys.

- The key, your questions and your model go straight from your browser to the AI you picked. BetterCad's server never
  sees them, unless you choose to keep the key with your account.
- The key stays in this tab, or on this device when you tick **Remember the key on this device**. Leave that off on
  a shared or school computer.
- Signed in, the key is saved to your kevsrobots account, encrypted, so Ask AI works wherever you sign in. Untick
  **Save it to my kevsrobots account** to keep it off the server. **Forget key** removes it everywhere.
- Set a spending limit on the key: you pay your AI provider for what you use.
- AI providers ask that you are 18 or older, so the setup asks once on each device.
- You can change the AI or the key later from **Settings** in the account menu (the Ask AI part), or from the gear on
  the Ask AI card.
- If the AI turns your key down, Ask AI says why and opens its settings. It also spots a saved password your browser
  filled in by mistake.

## Ask

Type what you want in the box ("A 60 × 40 mm plate, 4 mm thick, with an M3 hole in each corner") and press **Build**
or Enter. **Add picture** takes a photo or sketch.

- For anything over two steps, Ask AI shows its **plan** first and ticks each step off as it goes, with the step it is
  on and how long it has been thinking.
- It picks sensible sizes for a printed part and tells you which it chose. If your request is too vague to start, it
  asks one short question.
- It makes the main sizes into parameters, so you can change them later in Parameters.
- **Stop** ends the answer. Steps already made stay, and Undo takes them back.
- Each answer is one undo step, named after your question. **Undo this answer** on the card takes it all back until
  something else changes the model.
- Close the card while it is building and it carries on: a small card at the top of the view says it is still
  working, with **Show** and **Stop**.
- Closing the card keeps the conversation. The plus button starts a new one; the model keeps what was built.
- You can select and copy the conversation.

## What it can do

Ask AI works with the same actions the tools use. It builds the Fusion way: each part starts as a dimensioned sketch
(rectangles, circles, slots, polygons, outlines), then an extrude or revolve, with holes and cut-outs drawn in the
same sketch. Open the sketch afterwards and every size is there to change. Bosses, posts and pockets are sketches
too, extruded to join or cut. It only adds ready-made shapes (box, cylinder, sphere and the rest) for spheres and
tori, or when you ask for shapes by name.

It also moves, turns and resizes bodies, makes holes with a printed fit (press, sliding or loose), groups, joins,
cuts and intersects, patterns, copies, colours, renames and deletes bodies, and sets parameters. The list is `TOOLS`
in `web/src/ai/tools.ts`.

## Components

Anything with more than one part comes in components, like Fusion's browser: a top-level component for the whole
thing ("Rover"), sub-assemblies inside it ("Chassis", "Left drive") and a component for each printed part inside
those ("Left wheel", "Motor mount"). Each part's sketches and bodies sit in its own component, so you can find, hide
and move it. A single part stays in the model itself. Ask it to "put the wheels in their own component" and it moves
things between components too.

It can't make fillets or chamfers yet. When you need one, it builds what it can and tells you which tool to use for
the rest.

## In the Electronics workspace

Open Ask AI from the Electronics tab and it builds a board instead of a part. Describe it ("a two-motor robot with
a Pico and a LiPo battery", or "an Arduino shield that drives two motors and four servos") and it answers with a
plan first: what the board plugs into, the blocks it will use, how it is powered and what it assumed. Say yes, or
change the plan, and it places the blocks, joins their points, runs the rules check, pushes the schematic to a
board, lays it out and runs the board check. Say "just build it" to skip the plan.

- Name an Arduino shield or a Raspberry Pi HAT and it starts the board to that standard: the outline, connector
  and mounting holes are set and locked, and it wires each block to a pin of the Uno or Pi that can do the job.
  A HAT gets its ID memory.
- Laying the board out can take half a minute. Stop ends it and nothing is laid.

- It only places blocks and joins their points. It cannot add loose parts or draw wires of its own, so every circuit
  it makes is one that follows a datasheet, and the rules check vouches for how the blocks are joined.
- It uses Join it for me first, so it never joins a 5 V output to a 3.3 V pin, and it leaves a motor's own wires for
  you.
- It tells you what the check found that it could not fix, such as a supply asked for more current than it gives.
- Each answer is one undo step, as in the model.
- The conversation there is separate from the one about your model.

The tools are `ELECTRONICS_TOOLS` in `web/src/ai/electronicsTools.ts`: list blocks, place a module, place a block,
join a block, join two points, mark unused pins, describe the circuit, run the rules check, list the standards, start a
shield or HAT, push to the board, lay it out and run the board check. They and the parts library load only
when Ask AI is used in Electronics.

## For developers

- `providers.ts` calls each AI with `fetch` from the browser and runs the same loop for all three: ask, run the tools
  the AI calls, send back the results, until it answers in words.
- `tools.ts` holds the tool list, the system prompt and `runTool(doc, name, input)`, which is pure: it returns the next
  document and a short result for the AI.
- `settings.ts` keeps the provider, model and key on the device; `server/bettercad/aikeys.py` keeps a signed-in
  person's keys (see [accounts.md](accounts.md)).
