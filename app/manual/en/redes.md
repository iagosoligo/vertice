# Networks

The Networks tab adjusts traverses and total station networks by least squares: horizontal in 2D and elevations from
trigonometric height differences. Each project can have several networks (blocks); the data stay in the project's
`redes` folder. The tab is an optional module (⚙ → Modules → Networks).

## Creating a network

**New network** creates an empty network, to enter the observations by hand. You can also start from:

| Button | What it reads |
|---|---|
| Import field book (.fbk)… | the Civil 3D field book: known points, stations and readings |
| Observations (CSV/TXT) | the observations exported by the total station; the columns are confirmed in a table |

Readings can also be pasted from a spreadsheet into the field book (point, Hz, zenith, distance, hp, tab-separated).
Known points can come from the project points or from the base computed in the GNSS tab.

## Known points

- **Fixed:** does not move.
- **Weighted:** enters with its σ (by default 2 cm horizontal and 3 cm in elevation) and the adjustment can correct it.
- **Free:** approximate coordinates only.

**Freeze** turns the adjusted points into fixed points for later adjustments (to work section by section). A frozen
point cannot be moved or deleted without unfreezing it.

## Field book

Each station has the occupied point, the hi and the readings (sighted point, Hz, zenith, distance, hp). Free station:
the occupied point is new. Backsight and foresight: set up on a known point. Face left/right readings and repeated sets
are averaged. The **On** box turns a reading off without deleting it. The instrument standard deviations (σ Hz,
σ zenith, σ D, centring and heights) are set per network.

**Undo** and **Redo** are at the top (Ctrl+Z and Ctrl+Y) and cover what you type in the chosen network. The ✕ removes the
point, reading or station at once and shows a notice with **Undo**. Freezing and unfreezing are not undone this way; deleting
the whole network always asks.

## Adjusting

**Adjust** computes the network. The result shows, for the horizontal and the vertical parts, σ₀ and the χ² test, the
warnings, the **suspect readings** (with **Turn off**) and the adjusted points with σ and 95% ellipses. The network
diagram is on the right. A reading that misses by more than 1 m is left out of the adjustment, with a warning to check
the point name; for a height difference that closes with another prism height you get the hint "closes with a prism of…".

| Button | What it does |
|---|---|
| Test fixed points | adjusts again with each fixed or weighted point released, one at a time: a bad control point moves a lot |
| Compare… | compares the adjusted points with a TXT/CSV of coordinates (by name or by the point within 0.5 m) |
| Export CSV / TXT | adjusted coordinates (CSV with `;`, TXT with `,`, always with a decimal point) |
| Send to points | adds the adjusted points to the project points |
| Report… | A4 HTML report with the full adjustment |

## Station descriptions

**Station descriptions…** makes a PDF booklet with one page per station: up to 3 logos and the title, the coordinates
with σ, the location on an orthophoto, two photographs (looked up in the chosen folder as `<nome>.jpg` and
`<nome>-2.jpg`) and the network diagram. The chainage comes from the axis of a road in the works or is typed by hand.
The photographs folder is only read.
