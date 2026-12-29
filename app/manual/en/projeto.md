# Project

The Project page gathers everything that belongs to a project: the point clouds, the point base, the groups, the
point check and the export to Google Earth. Open it from Home (open a project) or from the Project tab.

## General

The yellow button is the next step: import points, open in the viewer (there is a cloud) or open in the Office (there are
points).

- **Point clouds:** the list of the project's clouds, with the source of each cloud's points. Adding joins a cloud that
  has already been processed; "Remove from the project" does not delete the cloud. **Move clouds to the project
  folder** moves the files from `dados\` to the project's `nuvens` folder (with each one's corrections and refinement).
- **Coordinate system:** says which system the points are in (it converts nothing). With no system set, the program
  uses PT-TM06 (EPSG 3763) and warns you.
- **Surface and outputs:** opens the surface in the Office and shows the outputs folder. "Inside the project" puts the
  outputs back in the `saidas` subfolder; "Bring everything here…" brings into the project folder what is elsewhere.
- **Remove from the list** hides the project on this computer without deleting anything. **Delete project** moves the
  folder to `projetos\_apagados`, from where it can be recovered; the clouds are not deleted.

## Points

A single point base: the points picked in the 3D Viewer and the imported field points (GNSS, total station…), as CSV
with the columns P, E, N, Z, D (or P, N, E, Z, D). Repeated numbers are renumbered or ignored, as you choose. The
list searches by number, description, `PA*` or ranges (`1001-1010`), and the selected points can be edited, exported
or turned into a group. Each point's source is kept in its own field, separate from the description.

## Groups

Dynamic sets defined by conditions (code, source, numbers…): a new point that meets them joins the group by itself.
They are used to create the surface from only some points, select in the 3D Viewer, export CSV and force a style on
the plan. On the plan, the group higher up wins.

## Check

**Check now** looks for problems in the point base (for example suspicious elevations or coincident points). Each problem can become a group, to see it in the 3D Viewer or fix it in one go.

## Google Earth

**Export KML** saves the points, the Office drawing, the SIGEF parcels, the profile lines and the contours to the outputs folder, clamped to the Google Earth
terrain. It needs the project's coordinate system.

## Settings (⚙)

The ⚙ in the top bar keeps the report profiles (professional, company, logo, SIGEF accredited professional code) and
chooses the modules that appear (SIGEF, Layout, Photogrammetry, Flights…). The active profile is the one used in the
reports until another is chosen.
