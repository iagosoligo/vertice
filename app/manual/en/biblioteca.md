# Library

The Library keeps the rules shared by all projects: what each point code does, the styles, the blocks, the layers and
the drawing settings. It has five modes: **Point codes · Styles · Blocks · Layers · Drawing**.

## Point codes

Points whose first description word matches a code get its layer and styles. Codes accept `*` and `?` (for example
`AR*` or `POSTE?`); the first that matches wins, so the order matters. For each code:

- layer, point style and label style;
- how the elevation is computed when picking (exact, ground median, highest, lowest);
- the shortcut **key** in the 3D Viewer picker.

**Test a description** shows which code catches it. Points with codes that are not here use the general style.

## Styles

Point styles (X, cross, circle, block, X + block, no symbol) and label styles (the fields, in the order they appear).
A style is used by as many codes as you like: changing it here changes them all.

## Blocks

The blocks shared by all projects: imported from a DXF (drawn in ZWCAD with BLOCK) or saved from the Office CAD. They
serve as point symbols in the styles and can be inserted in the CAD.

## Layers

The default layers (name, colour and linetype), used in the DXF and offered in the CAD, codes, groups and dimensions.
**Bring in the codes' layers** adds the missing ones.

## Drawing

The plan drawing scale and the text heights, in mm on paper, for points, parcels, profiles and the CAD drawing.
Option: **point labels as block attributes** (editable in ZWCAD with ATTEDIT).

**Restore default** goes back to the original library (a `.bak` copy of the current one is kept).
