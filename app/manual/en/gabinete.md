# Office

The Office is a project's working page: points, surfaces, CAD drawing, dimensions, parcels, volumes, profiles and the
works (roads, roundabouts, junctions, drainage and adjustments). Open it from the **Office** tab, with a project chosen
on the Home page. Everything you do is saved in the project automatically, and **Ctrl+Z** / **Ctrl+Y** undo and redo.

## Layout

- **Tabs at the top**: Points · Ground · Drawing · Dimensions · Parcels · Analysis · Works · View. Each one shows its
  tools on a ribbon above the drawing and opens its panel on the right. **Column** moves the tools to the left, as in
  older versions.
- **Objects** (on the left, Ctrl+Shift+O): the project tree — points and groups, surfaces, CAD layers, parcels,
  dimensions, profiles and works. The eye shows or hides; a click opens the object; a double click zooms to it.
- **Properties and Layers** (on the right): whatever is selected (line, text, block, parcel, dimension, point or works
  object), with its values to edit; below, the drawing's layers.
- **Command line** (below the drawing): type a command (L, M, CO, O, TR, DI, PARCELA…; **?** shows the list) or a point
  (`E,N`, `@dE,dN` or `@dist<azimuth`). Keyboard shortcuts work in any tab.

## Points and surfaces

1. In **Points**, import a CSV/TXT (P,N,E,Z,D or P,E,N,Z,D), type points in or export them. **Groups** pick points by
   code, number or zone and give them a style and a layer.
2. In **Ground → Surfaces**, create a surface from the points, from a cloud's keypoints or from a LandXML. Mark the one
   that is the **ground** for the roads (slopes, cross sections and volumes).
3. **Editing** fixes the triangulation: flip edges, delete triangles, remove points, force edges and apply breaklines.
   **View** controls the contours, the orthophoto and what is shown.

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

## Outputs

**Outputs ▾** gathers the exports: the plan as DXF (surface, contours, points and drawing, for finishing in ZWCAD), the
points as CSV, LandXML, Google Earth (KML) and the report. Exchange files (CSV, TXT, LandXML, KML) always use a decimal
point, whatever the language; layer names and point codes are not translated.
