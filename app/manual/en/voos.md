# Flight Planner

The Flight Planner organises drone flight plans into blocks: import the client requests, draw the axis or the area of
each flight over the satellite image, and Vértice arranges everything into folders, with the KMLs for FlightHub 2, the
list of authorisations per municipality (in Portugal) and the flight plan of each mission. It does not depend on
Vértice projects: each flight project is a folder of your choice (it can be on a NAS), with the file `vertice_voos.json`.

## Getting started

**New project…** asks for the name, the client code (it goes into each flight's name) and the folder to create it in.
In the project settings you choose the **Country** (UAS zones and limits), the corridor metres per side and the maximum
length of a flight. **Save** (Ctrl+S) updates the folders, KMLs and CSVs; if someone else saved in the meantime,
nothing is saved and you are asked to reopen the project.

## Preparation

1. Create a **block** (for example "Braga"): it gets the folder `01 - Braga`.
2. **Import requests…** reads the client's KML, KMZ, SHP, GeoJSON or GeoPackage. Requests are red and turn green when a
   flight covers them.
3. Draw the flights:

| Tool | What it does |
|---|---|
| ✎ New flight (D) | axis of a corridor; Enter, double-click or right-click finishes |
| ⬠ Polygon (P) | area of a flight; closes at the 1st vertex |
| ▭ Rectangle (R) | two clicks on one side and a third for the width |
| ✂ Divide (X) | splits the selected flight with a line |
| ✓ Flown line | drawn over what has already been flown, marks those flights as flown |

Vertices can be dragged; a white point in the middle of a segment creates a vertex; right-click removes it. With
**Fit** on, the cursor snaps to the vertices and sides of neighbouring flights (Alt turns it off). Ctrl+Z undoes.

**Delete** deletes the chosen flight (or the vertex, if one is chosen). Deleting a flight or a block does not ask: a notice with
**Undo** appears, and the folders on disk only change when you save.

Each flight shows the municipalities it passes through, the UAS zones the corridor touches, the OSM power lines within
100 m and the table of vertex coordinates. **Flights from a file…** and **Flights from the linked project's CAD…** create
flights from lines and polygons already drawn.

## Splitting a flight

**✂ Split…** splits a flight into parts, by minutes per flight or by number of parts (for example one per battery). The
minutes do not count the trip to and from the takeoff. The original flight stays as it is; each part goes into a
subfolder, with its own flight plan. If the flight changes, the parts become out of date: split it again.

## Flight plan

In the **Flight plan** sub-tab you choose the flight and the same fields as in Photogrammetry: drone, GSD or height,
overlaps, speed, stop-and-shoot or continuous photos, terrain following (with a linked Vértice project) and where to
export to (DJI Fly, Pilot 2, Litchi). **Takeoff H** and **▲ Control point** are placed on the map; **Suggest
distribution** spreads the control points. **Export** saves the KMZ (or the Litchi CSV), the KML, the DXF and the
control points in the flight folder.

## Zones, limits and report

The **Base data** show the CAOP (Portugal) or the IBGE municipal grid (Brazil), the country's UAS geographical zones
(**Update** or **Use an ED-269 or ED-318 JSON file you already have**) and the project's OSM power lines. The zones are
for reference only: always confirm the zones and NOTAMs with the official source before flying. In the block panel,
**Report…** makes the planning report (HTML and PDF) in the block folder.
