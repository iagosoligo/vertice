# 3D Viewer

The 3D Viewer shows the project's clouds in 3D (Potree) and is used to pick points, look at slices and refine the
ground. The panels are on the left; the right mouse button moves the view with any tool.

## Pick

Choose a code (or type a description) and click on the cloud to create a point. The keys shown in the panel choose the
code and **P** turns picking on or off.

| Key | What it does |
|---|---|
| Shift+click | uses the exact elevation of the clicked point |
| Alt + drag | moves a picked point (Esc cancels) |
| Ctrl+Z / Ctrl+Y | undo / redo |

**How the elevation is computed:** by each code's rule (Library) or, for all points, exact, ground median, highest or
lowest within a radius around the click. On a step (curb, low wall), codes with the "highest" elevation get the top
side.

## Points and groups

The list of picked and imported points: search, select, change the description or the source, export CSV/TXT
(always with a decimal point) and **Archive** (takes them out of the cloud and the export, keeping them aside to
restore). Imported points are edited on the Project page. The project's groups are shown, hidden and selected here.

## Layers and view

Turn clouds and classes on and off, colour (true colour, intensity, classification, single colour), point size, top
view without perspective, keypoints and the **Open in Registration** shortcut.

## Slices

- **Profile:** two clicks open the vertical profile between them, in a full-resolution window where you can also pick.
- **3D clipping box:** only what is inside stays visible and pickable; the handles move, stretch and rotate the box.
- **Horizontal slice:** the cloud seen from above only between two heights; walls become lines and corners sharp.

## Ground

**Refine and correct the ground:** choose an area, see the refinement result and correct it with polygons ("becomes
ground" or "no longer ground") before applying it to the whole cloud. Saved corrections apply to the keypoints and to
refining the whole cloud.
