# Scrap buggy: Gemini prompts

The starting prompts for this concept. Simon adjusted the result in Gemini afterwards to shorten the roll cage, and those follow-up messages are not recorded here.

The attached pictures were:

1. [Shape and size guide](shape-and-size-guide.png), rendered from the game's placeholder model. The seat was lowered about 10 cm and the hub bars left out.
2. [Scrap deposit concept](../m10-2026-11-12/assets/scrap-deposit.png).
3. [Recycler stage 1 sheet](../recycler-upgrade-progression-v1/stage-01-model-sheet.png), with its invented logo and wrong footprint numbers painted out.
4. [Engineer finish sheet](../m10-2026-11-12/assets/protagonist-finish.png).
5. [Opening scene concept](../m10-2026-11-12/gameplay/01-opening.png), cropped to remove the interface.

## How to use them

1. Start a new Gemini chat, choose its best image model, and attach pictures 1, 2 and 3. Paste prompt A.
2. When you like a sheet, stay in the same chat, attach pictures 4 and 5, and paste prompt B to see it in the game world.
3. Use prompt C first instead if you would rather compare a few designs before committing to a full sheet.

## Prompt A: concept sheet

```text
Create one concept sheet, landscape 4:3, for a vehicle called the "Scrap Buggy" from Scrapworks, a 3D factory game about restoring a damaged, dusty planet with machines built from salvage.

HOW TO USE THE ATTACHED PICTURES
Picture 1 (grey block model): the buggy's layout, proportions and size. Follow these. Ignore its grey colours and boxy simplicity.
Picture 2 (scrap pile): the painted finish and the colours. Match this closely.
Picture 3 (recycler machine): the page layout, and how rough salvaged machines are put together. Do not copy the machine itself, and use less rust and less surface detail than it has.

THE BUGGY
A small one-person off-road buggy, the player's first vehicle, hand-built from recovered scrap. It looks crude and patched together but sturdy, cheerful and believable, as if it really could drive.
- Open tub body made of mismatched welded and bolted plates, with a short flat nose and a simple front bumper bar.
- Four chunky off-road wheels at the corners, clearly separate from the body, with a few big tread blocks. The front wheels steer. Simple visible suspension arms fill the gap between body and wheels.
- Square roll cage of thick, slightly uneven tube over the driver. No roof, doors or windscreen.
- One patched seat in the centre, set low so a seated adult's head stays below the top of the cage, with a steering wheel in front. Both sides are open so the driver is easy to see and can climb in.
- One latched cargo crate mounted behind the seat, over the rear wheels.
- A small exposed electric motor at the rear axle with two or three thick cables. No exhaust, engine smoke or fuel cans.
Size: 2.6 m long, 1.8 m wide and 1.8 m tall. The driver is 1.9 m tall when standing.

STYLE
Hand-painted look for a low-poly 3D game: broad flat areas of colour, one base tone and one or two clear shadow shapes per material, small restrained highlights, thin consistent edges. Paint rust as a few large flat patches. Use chunky, slightly oversized parts, because players see the buggy from above at a distance. Keep bolts few and large.
Colours:
- Cream #F5D3A7: the main body panels, so the buggy stands out against brown soil
- Navy #1E394B: roll cage, chassis and dark openings
- Steel #617783: suspension, motor and metal parts
- Salvage brown #B16C46: a few rusty patch plates
- Coral #EA8054: one or two small accents only
- Dark charcoal tyres, never pure black
Avoid: photorealism, glossy or metallic shine, fine grime, scratches and noise, glowing lights, spikes, weapons, skulls, decorative gears, a military look.

THE SHEET
Plain warm cream background, no scenery and no people. Arrange it like picture 3:
- Large front three-quarter view on the left, seen from above at about 45 degrees.
- Four smaller views on the right: front, side, back and top. All five views show exactly the same buggy, with the same panels, patches and colours in the same places.
- A bottom strip with three panels: key parts, size and colour swatches.
Use only this text, spelled exactly:
Title: "SCRAP BUGGY". Subtitle: "CONCEPT SHEET". Corner tag: "STAGE 1".
View labels: "FRONT", "SIDE", "BACK", "TOP".
Part labels with thin pointer lines: "ROLL CAGE", "DRIVER'S SEAT", "CARGO CRATE", "SALVAGED TUB", "FRONT WHEELS", "REAR MOTOR".
Panel titles: "KEY PARTS", "SIZE", "COLOURS". In the size panel: "2.6 m long", "1.8 m wide", "1.8 m tall".
No logo and no other text.
```

## Prompt B: in the game world

Attach pictures 4 and 5 with this one.

```text
Now show this exact buggy being driven in the game world. Keep its design, proportions, colours and patches identical to the sheet.
Picture 4 is the driver: the same woman, outfit and hair, seated in the buggy with both hands on the steering wheel. Her head stays below the top of the roll cage.
Picture 5 is the world: match its ground, plants, rocks, lighting, painted finish and high camera angle.
Landscape 16:9. The camera looks down at about 45 degrees from about 12 m away, so the whole buggy is visible with plenty of ground around it. It drives across dry orange-brown soil towards the lower left, leaving two soft, darker wheel tracks that curve away behind it and a small puff of stylised dust at the rear wheels. The soil is mostly bare, with a few patches of green returning.
No interface, text, logo or other vehicles.
```

## Prompt C: compare three designs first

Attach pictures 1, 2 and 3 with this one.

```text
Create one landscape 16:9 picture comparing three different designs for the same small scrap-built buggy, side by side at the same size and the same front three-quarter angle, on a plain warm cream background. Label them "A", "B" and "C" with no other text.
Picture 1 sets the layout, proportions and size. Picture 2 sets the painted finish and colours. Picture 3 shows how rough salvaged machines are put together in this game; do not copy the machine itself.
A: the simplest build, mostly bare frame with a few plates.
B: boxy and patched, with a fuller body of mismatched panels.
C: rounder and friendlier, using recovered drums and pipe sections.
All three follow the description below.

THE BUGGY
A small one-person off-road buggy, the player's first vehicle, hand-built from recovered scrap. It looks crude and patched together but sturdy, cheerful and believable, as if it really could drive.
- Open tub body made of mismatched welded and bolted plates, with a short flat nose and a simple front bumper bar.
- Four chunky off-road wheels at the corners, clearly separate from the body, with a few big tread blocks. The front wheels steer. Simple visible suspension arms fill the gap between body and wheels.
- Square roll cage of thick, slightly uneven tube over the driver. No roof, doors or windscreen.
- One patched seat in the centre, set low so a seated adult's head stays below the top of the cage, with a steering wheel in front. Both sides are open so the driver is easy to see and can climb in.
- One latched cargo crate mounted behind the seat, over the rear wheels.
- A small exposed electric motor at the rear axle with two or three thick cables. No exhaust, engine smoke or fuel cans.
Size: 2.6 m long, 1.8 m wide and 1.8 m tall. The driver is 1.9 m tall when standing.

STYLE
Hand-painted look for a low-poly 3D game: broad flat areas of colour, one base tone and one or two clear shadow shapes per material, small restrained highlights, thin consistent edges. Paint rust as a few large flat patches. Use chunky, slightly oversized parts, because players see the buggy from above at a distance. Keep bolts few and large.
Colours:
- Cream #F5D3A7: the main body panels, so the buggy stands out against brown soil
- Navy #1E394B: roll cage, chassis and dark openings
- Steel #617783: suspension, motor and metal parts
- Salvage brown #B16C46: a few rusty patch plates
- Coral #EA8054: one or two small accents only
- Dark charcoal tyres, never pure black
Avoid: photorealism, glossy or metallic shine, fine grime, scratches and noise, glowing lights, spikes, weapons, skulls, decorative gears, a military look.
```

When you pick one, say: `Use design B for the full sheet.` Then paste prompt A.

## Quick fixes

Ask for one change at a time, and end each with "Keep everything else exactly the same."

- **Too rusty or detailed:** Simplify the surfaces to broad flat colour like picture 2. Paint rust as three or four large flat patches only.
- **Blends into the soil:** Make the main body panels cream and the frame navy. Keep brown for a few patch plates.
- **Too orange:** Limit coral to one or two small parts.
- **Views do not match:** Redraw the four small views so they show the same buggy as the large view, panel for panel.
- **Wrong size:** Match the proportions in picture 1. The wheels are 0.76 m across and the top of the cage is 1.8 m from the ground.

## Driver fit view

Generated from the [concept sheet](concept-sheet.jpg) and the [engineer finish sheet](../m10-2026-11-12/assets/protagonist-finish.png), at 3:2.

```text
Picture 1 is the approved concept sheet for the Scrap Buggy. Picture 2 is its driver.
Draw one clean side view of this exact buggy, facing left, with the driver seated in it, to check that she fits. Straight-on side view with no perspective, on a plain warm cream background with a simple ground line.

The driver is a tall adult, 1.89 m when standing, and the buggy is 2.6 m long. Draw her at that true scale: standing up, she would be almost three quarters of the buggy's length. Do not shrink her to fit.
Make her fit by changing the seat only: set the seat right down on the tub floor and recline its back, like a go-kart or sand-rail seat, with her legs stretched forward under the nose. Both hands are on the steering wheel, elbows slightly bent, eyes on the way ahead. Leave a clear hand's width between the top of her hair and the underside of the roll cage. Raise the roll cage slightly only if that is needed for the gap.
Keep everything else from picture 1 the same: cream patched tub, navy tube cage, steel bumper, wheels, coral bracket, cargo crate, rear motor, colours, line weight and flat painted finish. Keep her outfit and hair from picture 2.
No text, labels, logo or other views.
```
