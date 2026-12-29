# Office

The Office is a project's working page: points, surfaces, CAD drawing, dimensions, parcels, volumes, profiles and the
works (roads, roundabouts, junctions, drainage and adjustments). Open it from the **Office** tab, with a project chosen
on the Home page. Everything you do is saved in the project automatically, and **Ctrl+Z** / **Ctrl+Y** undo and redo. This works on any
tab, in the order things were done, deleted points included; importing, typing in and editing project points are not covered.

Anything that can be undone is deleted without asking, and a notice with an **Undo** button appears at the bottom. What cannot
be brought back (surfaces, files, projects) always asks first and says what is lost. The top bar shows whether everything is
saved; **Ctrl+S** saves at once.

## Layout

- **Tabs at the top**: Points · Ground · References · Drawing · Dimensions · Parcels · Analysis · Works · View. Each one shows its
  tools on a ribbon above the drawing and opens its panel on the right. **Column** moves the tools to the left, as in
  older versions.
- **Objects** (on the left, Ctrl+Shift+O): the project tree — points and groups, surfaces, CAD layers, parcels,
  dimensions, profiles, works and references. The eye shows or hides; a click opens the object; a double click zooms to it.
- **Properties and Layers** (on the right): whatever is selected (line, text, block, parcel, dimension, point or works
  object), with its values to edit; below, the drawing's layers.
  Layers open by themselves on Drawing; on the other tabs only their title shows until you click it.
- **Empty project:** four buttons in the middle of the drawing let you start: import points, type them in, import a DXF
  or take them from the cloud.
- **Undo, Redo and View all** are on the top bar, next to the time of the last save.
- **Command line** (below the drawing): type a command (L, M, CO, O, TR, DI, PARCELA…; **?** shows the list) or a point
  (`E,N`, `@dE,dN` or `@dist<azimuth`). Clicking the line shows the latest replies.
  Keyboard shortcuts work in any tab.
- **Arrow (Select)**, at the start of the ribbon and the same on every tab: a click selects; on an empty spot, two
  clicks make a **rectangle** and dragging makes a **lasso** (to the right only what is fully inside, to the left also
  what it crosses). Shift adds, Ctrl removes. The **filter** next to it says what gets selected (Everything, Points,
  Drawing or Dimensions) and applies on every tab. **Delete** deletes what is selected; **Esc** leaves the tool and then
  clears the selection. The middle or right button moves the view.

## Points and surfaces

1. In **Points**, import a CSV/TXT (P,N,E,Z,D or P,E,N,Z,D), type points in or export them. **Groups** pick points by
   code, number or zone and give them a style and a layer.
   Unticking a group hides its points on the plan; **◉** shows only that group.
2. In **Ground → Surfaces**, create a surface from the points, from a cloud's keypoints or from a LandXML. Mark the one
   that is the **ground** for the roads (slopes, cross sections and volumes).
3. **Editing** fixes the triangulation: flip edges, delete triangles, remove points, force edges and apply breaklines.
   **View** controls the contours and what is shown.

## References and orthophotos

The **References** tab holds every image under the drawing, wherever it came from. The **In the drawing** list follows the drawing order:
whatever is higher covers what is lower, and the satellite image comes last.

- **+ Add…** opens an image (GeoTIFF, JPG or PNG with coordinates), a PDF or a DXF. **Choose orthophoto…** sets the project orthophoto: there is only
  one, meant for very large files.
- On each one: the check box shows or hides it; the slider changes the **opacity**; **◎** zooms to it; **⟳** reads the file again;
  **▲** and **▼** change the order of the images; **Remove** takes it out of the project without deleting the file. **Place by 2 points** places an
  image that has no coordinates.
- **Made from the cloud** keeps the orthophotos and plans generated in this project: **Add the image** puts them in the drawing. **Delete…** sends the files to the
  Windows Recycle Bin (on a network drive they are deleted for good) and takes the image out of the drawing.
- **To CAD…**, on the project orthophoto card, prepares the orthophoto for Civil 3D and ZWCAD, which cannot open BigTIFF files. By
  default you get JPEG tiles with a DXF that puts them in place (open the DXF); a single compressed GeoTIFF is also
  available. You can choose a lighter resolution or only the visible area. The output goes to `ortofotos_cad`, in the
  project outputs.
- **From the cloud…** makes a scaled top-view orthophoto from the cloud. Choose the area, the image (true
  colour, greyscale or shaded relief) and the **highlighting**, which makes kerbs, walls, slopes and roofs stand out in the
  image itself. If you want vector lines, turn on **Draw the edges as lines** and **Draw the buildings**: they go to a DXF,
  with elevations, on separate layers. At the end, attach the image to the drawing and import the lines. Review them:
  vegetation, rubble and vehicles also produce lines, and low kerbs may be missed in drone clouds. It needs classified ground.
  In the image, **Vertical density** shows what is under the roofs: the more height with points at a spot, the darker it gets.
  Walls, columns and poles come out dark; ground and roofs, light.
  **Draw the walls** also gives them as lines, even under roofs. Check them: containers and lorries come out too.
  Large areas with a fine pixel are split into blocks, but **Add the image** inserts them as one, and so does the DXF. They take
  a few minutes.
  The **Pixel** goes from 0.2 to 50 cm. Below 1 cm is only worth it for very dense clouds and close to the scanner: Vértice warns you
  when the pixel is finer than the cloud.

## Drawing, dimensions and parcels

- **Drawing** is the CAD: polylines, circles, texts, blocks, hatches, and the modify tools (move, copy, rotate, mirror,
  offset, trim, extend, fillet, array…), with snaps, ortho and polar tracking (F3, F8, F10, F11). The Library layers
  set the colour and linetype. **Import DXF…** brings in a drawing from ZWCAD or AutoCAD.
- **Dimensions** measures and dimensions distances, areas, angles, bearings and coordinates; dimensions go into the
  plan DXF.
- **Parcels**: ＋ Parcel (click inside an area closed by the CAD lines), from a polyline, split (by line, by area or as a
  subdivision) and merge; the **area table** is exported as CSV.

## Analysis

- **Volumes**: choose the surface and what to compare it with (another surface or a plane), optionally a polygon, and
  press **Calculate volumes**. The cut and fill map and the **Report** (HTML to print as PDF) show the result.
- **Profiles**: draw a line (or give coordinates, or an alignment) to see the long section in the dock, with cross
  sections and volumes by cross sections.
  The **Close the ends like Civil 3D** option also adds half an interval beyond the end of the surface:
  turn it on only to compare with reports made in Civil 3D.

## Works

- **Roads**: horizontal alignment by PIs with radius and clothoid, vertical alignment by PVIs, typical section with
  slopes down to the ground, cross sections, volumes and setting-out points (CSV and DXF). A centreline can also come
  from a DXF polyline.
- **Roundabouts** and **Junctions** connect roads (roundabout with arms; T-junction or crossroads with edge fillets).
- **Drainage**: sewers and gutters with manholes, gullies and outfall; the check shows where the slope, cover or depth
  do not comply.
- **Adjustments**: detail edits on top of the works (elevation of a point or profile of a line), which follow changes to
  the parameters.
- Everything in the Works tab saves itself. In the **typical section**, Esc and ✕ ask what to do if there are changes not applied.

## Outputs

**Outputs ▾** gathers the exports: the plan as DXF (surface, contours, points and drawing, for finishing in ZWCAD), the
points as CSV, LandXML, Google Earth (KML) and the report. Exchange files (CSV, TXT, LandXML, KML) always use a decimal
point, whatever the language; layer names and point codes are not translated.
