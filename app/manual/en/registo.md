# Registration

The Registration tab joins and georeferences clouds (mainly SLAM scans) and corrects a scan's drift using the station
points. It only works with a project open. The cloud files do not change while you work: each cloud has a matrix
saved in `registo.json` and the 3D view shows it already transformed.

## Groups

The clouds are organised in a tree of groups, like the *clusters* of other programs. **▣ Group the ones turned on**
puts the visible clouds into a new group; you can also drag clouds and groups into a group. Register from the bottom
up: first the blocks of scans, then the group that joins them and, finally, the georeferencing. The **anchor** (⚓)
stays fixed in the internal methods.

**Undo** and **Redo** are at the top (Ctrl+Z and Ctrl+Y); in Trajectory they cover its points. Picking starts switched off: press P
to switch it on.

## Registering a group

Choose the method and press **Register**. Only what is inside the group moves.

| Method | What it does |
|---|---|
| Rough | finds each piece's position by itself (heading and translation) and refines by ICP; ⚠ below 1.15 confidence |
| Cloud-to-cloud | measures the overlapping pairs by ICP and adjusts all the pieces at once |
| Common points | the same point marked on two pieces; block adjustment |
| Georeference | by the control points (GNSS, total station); "use" off = validation only |

The result shows σ0, the worst pair, the worst point, the validation and the warnings. An observation that nothing
else checks appears as **no check**. Once registered, the group is locked; **↶ Back to before this registration**
restores everything. **Save** creates new clouds in the current position (the originals stay as they are).

## Split into segments

A SLAM scan drifts along its path. **✂ Split into segments…** divides it in path order (GpsTime); each segment becomes
a piece, held to its neighbours by joints that let it bend.

## Trajectory

Corrects a SLAM scan's drift using the station points only: choose the scan → **Prepare** → import the station points
(CSV) → **＋ Mark target** → **Compute** → **Apply**. Each target is a control or a check target (check targets give
the honest RMSE).

- **By space** (default): for SLAM that closed the path; the same spot always gets the same correction.
- **By time:** for SLAM that did not close the path; each point is corrected by the instant it was seen.

The corrected cloud is saved next to the original, with a report.
