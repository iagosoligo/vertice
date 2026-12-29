# Photogrammetry

The Photogrammetry tab handles drone photos: control points, processing with OpenDroneMap (free) or Agisoft
Metashape Professional, and the results (cloud, orthomosaic, DSM/DTM). It is an optional module (⚙ → Modules). Flight
planning has moved to the Flights tab; this project's old planner is still available.

## Flight

A flight is a folder of drone photos. The photos stay where they are; the program only reads each one's position and
camera. The map shows each photo's centre: click one to see it and, if it is blurred or outside the area, exclude it
from processing.

## Control points

Targets measured in the field come in as project points (or through **Import targets CSV…**). Add them to the flight
as **control** (they go into the adjustment) or **check** (they are left out and measure the accuracy at the end). At
least 5 control points are recommended, spread over the area and not in a line.

**Mark on the photos:** click the centre of the target; the program looks for the checkerboard crossing up to 3 px
around it.

| Key | What it does |
|---|---|
| Shift+click | marks without refining |
| F | refines again |
| ← → | previous / next photo |
| L | magnifier |
| Delete | removes the mark |

Ideally, 3 to 5 photos are marked per point.

When you delete a flight you choose between **Delete everything** and **Delete and keep the folder** (the ODM working folder); Cancel does nothing.

## Process

Choose the engine and the quality profile. For ODM, locate `run.bat` in the folder where it was installed; for
Metashape, `metashape.exe`. Empty fields use the usual value. With an electronic shutter while moving, turn on the
*rolling shutter* correction. Processing runs in the background and can be cancelled.

## Results

**Bring into the project** adds the cloud (which goes on to normal processing: ground, COPC) and the DSM/DTM. The
**Orthomosaic** is generated as a single GeoTIFF (for GIS) or as JPEG tiles with DXF (for ZWCAD and Civil 3D).
**Adjustment** shows the errors on the control and check points; **Accuracy (elevations on the DSM)** compares them
with the DSM and the cloud. **Clean the working folder** deletes the intermediates (tens of GB) and keeps the results.
