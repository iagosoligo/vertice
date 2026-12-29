# Home

Home is the first page of Vértice. It holds your **projects** (a job with its clouds, points and surfaces) and the
**point clouds** already processed. The tabs at the top lead to the rest of the program; those that need a project
stay grey until you open one.

The everyday pages stay in view; the others are in the **More** menu. The pin next to each one keeps it on the bar.

## Creating a project

1. Click **New project**.
2. Give it a name (no accents or spaces: the program adjusts it) and choose the **coordinate system** of the points,
   by its EPSG code (for example 32629 for WGS 84 / UTM 29N or 3763 for PT-TM06/ETRS89).
3. Choose where to create it: in the program folder or in another folder, for example on your cloud drive.
4. Tick the clouds you already want in the project (they can also be added later) and click **Create project**.

The coordinate system converts nothing: it only says which system the points are in, for KML, SIGEF, the satellite
image and flights.

## Opening projects from another folder

If your projects are on a cloud drive or were created on another computer, use **Open projects from a folder…** in
the project list. Choose a project folder or a folder with several. Nothing is copied or deleted: the program just
starts showing them on the Home tab.

## Processing a cloud

1. Click **Process new cloud** and choose the point cloud file: **LAS**, **LAZ**, **E57**, **PTX**, **PTS**, **PLY**, **PCD** or text (**XYZ**, **TXT**, **CSV**).
2. Choose the **survey type** (drone, mobile LiDAR, terrestrial laser scanner...): it sets the ground classification
   values. The **advanced options** are only needed in difficult cases.
   If you only want the cloud for viewing and measuring, untick **Classify the ground and remove noise**: it is faster
   and any classification already in the file stays as it is.
3. Click **Process** to start now, or **Add to queue** to process it when its turn comes.

For several clouds at once, use **Choose several (queue)**: they all go into the queue with the same options.

## The processing queue

The queue processes one cloud at a time, on its own; you can leave it running overnight. While there is work the
computer won't sleep, but the Vértice window must stay open.

| Button | What it does |
|---|---|
| Pause | the running cloud finishes and the next one won't start |
| Clear finished | removes finished tasks from the list |
| Move up / Move down | changes the order of the waiting ones |
| Remove from queue | removes a task that has not started yet |

## Refining the ground

On a cloud's card, **Refine ground** fixes the existing classification without reprocessing: it removes debris and
low vegetation from the ground and gives back what was left out close to it. It takes minutes. **Restore the original
classification** undoes the refinement.

## Language

The language is chosen in the corner of the Home tab (and also in the **About Vértice** window). The page reopens
straight away in the chosen language. Files the program writes for other programs (CSV, LandXML, KML) always use a
decimal point, whatever the language.
