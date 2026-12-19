---
title: Build with Ask AI
course: Learn BetterCad
lesson: 17
minutes: 10
start: none
answer: none
---

# Build with Ask AI

You will describe a motor mount plate in words and let Ask AI build it, then change it by asking again, by hand and
from Parameters. What Ask AI makes is ordinary timeline steps, the same ones you make with the tools, so nothing it
builds is locked away. It takes about 10 minutes, and you need an API key for Claude, ChatGPT or Gemini.

The steps are written for the lesson player (#239): each `##` heading is a step, `bettercad:` links open a tool, and
the comment under a step says how the player knows it is done. Until the player is built, read it as a page and
follow along in the app.

## Set up your AI

Press [Ask AI](bettercad:tool/ai.ask) on the top bar, or Ctrl+I. The first time, it asks which AI to use. Pick
Claude, ChatGPT or Gemini, then a model, and paste your API key. Get a key from the link on the card, and set a
spending limit on it: you pay your AI provider for what you use.

Your key, your questions and your model go straight from this browser to the AI. BetterCad never sees them. If
you're signed in, the key is saved, encrypted, to your kevsrobots account so it works wherever you sign in; untick
that if you'd rather it didn't. Leave Remember the key on this device off on a shared or school computer.

<!-- done: ai key -->

## Describe a part

In the box, type:

> A motor mount plate 60 mm by 40 mm and 4 mm thick, with an M3 hole 5 mm in from each corner and a 22 mm hole in
> the middle for the motor's boss.

Press Build. Ask AI shows its plan first, then ticks off each step as it builds, with the step it's on and how long
it has been thinking. When it finishes, it says what it made and the sizes it chose.

<!-- done: ai answer -->

## Look at what it made

Look at the timeline: the plate, the holes and the group that cuts them are steps like any other. Look at the
browser: the bodies have names. Open Parameters: the main sizes are parameters, so you can change them later.

Drag the timeline's marker back to see the model as it was a few steps ago, then drag it to the end again.

<!-- done: timeline -->

## Ask for a change

Ask again:

> Make it 5 mm thick, and add a 10 mm by 4 mm slot near each short end for a cable tie.

If you don't like the answer, choose Undo this answer on the card. Each answer is one undo step, named after your
question, so one Undo takes back everything it did.

<!-- done: ai answer 2 -->

## Change it yourself

Open Parameters and change the plate's width. The holes stay where they belong, because the AI placed them from the
parameters.

Then add what Ask AI can't make yet: press [Fillet](bettercad:tool/tool.fillet) (G), click the plate's four upright
corner edges, type 3 and press Enter. Ask AI builds with shapes, holes, groups, patterns and parameters; for
fillets, chamfers, sketches and extrudes it tells you which tool to use.

<!-- done: feature fillet -->

## Keep going while it works

Ask for something bigger, such as "add a second plate standing up at the back edge, with the same holes", and close
the card while it builds. A small card at the top of the view shows it's still working, with Show to bring the
conversation back and Stop to end it. Steps it already made stay when you stop, and Undo takes them back.

The plus button on the card starts a new conversation. The model keeps what was built.

<!-- done: ai answer 3 -->

## What you learned

- Ask AI uses your own key, and talks to the AI straight from your browser.
- It shows a plan, then builds normal timeline steps you can edit, scrub and undo.
- Main sizes become parameters, so changing the part later is a number in Parameters.
- Fillets, chamfers, sketches and extrudes are yours to add with the tools.

[Ask AI](../ask-ai.md) has the details.
