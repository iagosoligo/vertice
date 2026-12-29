# 3D Viewer

The 3D Viewer shows the project's clouds in 3D (Potree) and is used to pick points, look at slices and refine the
ground. The panels are on the left; the right mouse button moves the view with any tool.

## Pick

The Viewer opens with picking **off**: turn it on in the top bar, or with **P**, to mark points.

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
restore). Imported points are edited on the Project page. The project's groups are shown, hidden and selected here. Unticking a group hides
its points, in the profiles and the horizontal section too; **◉** shows only that group.

## Layers and view

Turn clouds and classes on and off, colour (true colour, intensity, classification, single colour), point size, top
view without perspective, keypoints and the **Open in Registration** shortcut.

## Slices

- **Profile:** two clicks open the vertical profile between them, in a full-resolution window where you can also pick.
- **3D clipping box:** only what is inside stays visible and pickable; the handles move, stretch and rotate the box.
- **Horizontal slice:** the cloud seen from above only between two heights; walls become lines and corners sharp.
- **Plan for CAD:** at the bottom of that window, saves the slice as a scaled image and DXF, with the walls already
  drawn (round pillars and curves become circles and arcs). Choose the area, pixel and colour and click **Generate**. Review the walls: furniture and areas without points
  cause extra lines or gaps. On upper floors use a fixed elevation. In the Office it is under References → **Made from the cloud**.
- **Façade or section for CAD:** open the profile along the façade (A on your left) with a width of 1 to 2 m and click
  **To CAD…**. For a section through the building, use 10 to 20 cm. You get a scaled image and a DXF with the lines, where
  X is the distance from A and Y is the elevation.
- **Timber stacks** (**Measure stacks…**): the volume of each column of logs is the area of the outline on the profile × the
  thickness (the length of the logs).
  1. **Column profile:** two clicks on the cloud along the column, starting and ending on the ground, slightly beyond it.
     If the stack is curved, use **Curved profile**: click the vertices along the **middle** of the column and finish with Enter or a
     right-click. The profile is unrolled along that polyline. In the Profile block, **Profile along a polyline** does the same for anything.
  2. **Suggest outline** proposes it from the points, with a straight base between the ground at both ends; always check it. Or **Draw
     outline**: click around it (snaps to the points; Shift: free) and close with Enter or on the first vertex.
  3. Correct it: drag a vertex to move it, drag the middle of a side to add one, right-click to delete.
  4. Enter the **Thickness (m)** and go to the next one with **Column ▶**, which moves sideways by one thickness.
  The table gives each column, the subtotal per stack and the total. The volume is the **stacked** one, including gaps; enter the
  stack's coefficient to get the solid volume too. **Export all** saves an Excel file with formulas, two DXFs and a report with
  images: leave the 3D view as you want it in the report.

## Ground

**Refine and correct the ground:** choose an area, see the refinement result and correct it with polygons ("becomes
ground" or "no longer ground") before applying it to the whole cloud. Saved corrections apply to the keypoints and to
refining the whole cloud.
