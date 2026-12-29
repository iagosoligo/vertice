# Layout

The Layout page makes print sheets of the project (A4 to A0, portrait or landscape) with lines, rectangles, texts,
images and drawing views. Layouts are kept in the project's `layouts` folder and are saved automatically.

## Tools

| Tool | Key | What it does |
|---|---|---|
| Select | Esc | select, move and scale; on an empty spot, two clicks = rectangle, drag = lasso (Shift adds, Ctrl removes) |
| Text | T | click where the text goes |
| Rectangle | R | drag the rectangle |
| Line | L | click the points; Enter or double click finishes |
| Image | | PNG or JPEG |

A click selects the whole group (table, title block, grid…); **Alt**+click just the piece; **Shift**+click adds.
Dragging moves in 0.5 mm steps (Alt free); the arrows move 0.5 mm (Shift 5 mm). The corners scale keeping the
proportion. Ctrl+D duplicates, Ctrl+G groups, Ctrl+Shift+G ungroups, Ctrl+Z / Ctrl+Y undo and redo.

**View:** mouse wheel to zoom, middle button or Space + drag to move, **F** fits the sheet.

## Office and SIGEF views

A view is a frame with a scale (1:N) that shows the Office or SIGEF drawing, **always the current one**. In the panel
you choose the scale, the centre, the layers, the points and the numbers. **Ctrl+drag** inside the view moves the
drawing and **Ctrl+wheel** changes the scale; the corners change the frame size.

## SIGEF plan

In SIGEF, "Plan in layout" creates the plan's layout to edit here. **Update from the SIGEF plan** redoes the plan with
the current data and keeps what was edited (moved blocks, changed texts, what was deleted or added). The **plan
drawing scale** can be the SIGEF one, automatic or 1:N.

## Outputs

**PDF** (the same as what you see) and **DXF** (sheet in mm, 1:1, to finish in CAD), in the outputs folder, under
`Layouts`.
