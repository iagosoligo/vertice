# GNSS

The GNSS tab post-processes static GNSS surveys: it reads the base RINEX files, downloads the reference stations (RBMC
in Brazil, ReNEP in Portugal) and computes the base position by triangulation or by PPP. The data stay in the project,
in the `gnss` folder; the original RINEX files never change. Times are always GPS time.

## Before you start

Each computer needs, once and with internet access, the tools and the station lists:

```
python gnss_preparar.py --tudo
```

While anything is missing, the page shows a banner with this command. The tab is an optional module
(⚙ → Modules → GNSS).

## Importing a session

**Import RINEX…** accepts RINEX 2.11 and 3.x, also compressed (`.gz`, `.zip`) and Hatanaka (`.crx`). The panel shows the
marker, receiver, antenna and height (which you can correct), the approximate position, start, end, duration, interval
and systems. Without an approximate position in the header there is no map and no suggested stations.

## Reference stations

The map shows the session (●) and the nearest stations (▲ RBMC in green, ReNEP in blue). On import the three nearest,
up to 500 km, are ticked; click a station, on the map or in the list, to tick or untick it. RBMC and ReNEP stations, or
mainland and island stations, are not mixed in the same base.

**Download** fetches, for the session window (with 10 minutes of slack), the RINEX of the ticked stations, the IGS
broadcast ephemerides and the ANTEX. They go into a cache shared by all projects; each file shows ✓ or ✗ with the reason.

## Check

**Check** computes the single-point position (GPS only) along the session and shows whether the antenna was
**stationary** ✓ or **moved** ⚠, with a chart of the horizontal offset and height, the stationary periods, data gaps and
satellites. It also runs on its own when processing. A session in which the antenna moved is not computed whole as
static (it would give errors of metres): click **Use** on a stationary period, or tick **Compute anyway** in the
options.

## Processing options

By default everything is **Automatic**, which is recommended:

- GPS only (other constellations spoil long vectors with some receivers);
- vectors under 10 km: broadcast ionosphere (Klobuchar) and Saastamoinen troposphere; longer ones: estimated
  ionosphere and zenith delay;
- fix-and-hold ambiguities with ratio 3; 15° mask (10° for PPP); 30 s interval in sessions of 1 h or more.

In **Processing options** you can change the constellations, the processing window (GPS time), the mask, the interval,
the ionosphere, the troposphere, the ambiguities and the ratio, and how the height was measured (vertical to the ARP,
vertical to the phase centre, or slant to the edge with the antenna radius). If the antenna is not in the ANTEX, enter
the phase centre above the ARP. The options are saved in the session and shown in the result and the report; **Reset to
automatic** goes back to the default.

## Satellites × time

Each session shows a chart with one row per satellite over time: the colour is the signal (green ≥ 40, orange 30–40,
red < 30 dB-Hz), white ticks are cycle slips and the blue lines the processing window. **Drag** along a row to cut that
satellite in that period, **click the name** to remove it entirely and **click a cut** to undo it. The cuts are stored
in the session options and applied to a copy of the RINEX when you process again (the base, the PPP or the rover; for
a rover also the base's cuts); the original file does not change. RINEX 3 only.

## Processing the base

| Button | What it does |
|---|---|
| Process the base | one RTKLIB vector per ticked station, epochs through VEMOS (RBMC) and the least-squares adjustment |
| PPP | static PPP with the IGS orbits and clocks; GPS only, needs 4 h or more |
| Report… | HTML processing report (opens in the browser; print it to PDF) |
| IBGE-PPP… | opens the IBGE-PPP page and shows the RINEX in Explorer (Brazil) |

The result gives σ₀, the χ² test, the residuals of each station and the final coordinate with its precisions. A
station that **pulls badly** is flagged: untick it and process again. With two stations it cannot tell which one is
wrong; with one, there is no redundancy.

The **position used in the field** (E, N and ellipsoidal h) is used to compare before and after; if empty, the one from
the RINEX header is used. With both triangulation and PPP done, the panel also shows the **Triangulation − PPP** difference.

The **Comparison** brings together the PPP, the triangulation and **IBGE-PPP**: type the E, N and h from the IBGE
report to see the differences (they also go into the report).

## Rover points

After processing the base, import the rover RINEX files (you can pick several at once). A file that fits inside a
base's time window (within 50 km and at most half as long) comes in as a **rover** of that base and is listed below
it; each session's **Role** is changed in the panel (Base or Rover, and which base).

- **Process the rover** (or **Process all** on the base) computes an RTKLIB vector from the fixed base to the point,
  over the window in which both were logging, with the rover's processing options and each antenna height.
- The phase solution is checked against the **differential code (DGPS)** one. If they disagree (more than 3 m
  horizontally or 6 m vertically), the point keeps the DGPS solution, shown in red with metre-level precision. This
  happens with wrongly fixed ambiguities or a rover under trees: the panel shows the rover and base L1 signal and
  warns when the rover's is much lower.
- On the base, **Base coordinate for the rovers** chooses which base coordinate is used: triangulation, Vértice PPP
  or IBGE-PPP typed by hand (Automatic: IBGE-PPP, else triangulation, else PPP). Changing it updates every point at
  once, with no reprocessing.
- The base's **Points (rovers)** table lists the base and the points, with solution, E/N/h and σ; the base
  **Report** includes the points section.

A rover check only warns (it does not block the computation): short occupations with a weak signal make the single
position look like movement.

## RTK points and outputs

**Import RTK…** reads the controller CSV (with a header: Name, Latitude/Longitude or North/East, Altitude, Solution,
HRMS/VRMS and the base of each point) or a simple CSV (name, N, E, h). The points are grouped by the base used in the
field; each group links itself to the processed base within 50 m (or you pick it). Each point is shifted by
**Δ = corrected base − base used in the RTK** (E, N and ellipsoidal height); if the corrected base changes (for example
when you type the IBGE-PPP), the points follow. In a CSV without the base, type E, N and h of the base used in the field.
A group measured from a network station, with no processed base nearby, stays **without translation**. The **Report**
shows the Δ and each point before and after.

**Final points** gathers the bases, the rovers and the RTK points, with the SIGEF method (PG1 static, PG8 DGPS, PG6 RTK,
PG9 PPP) and the precisions:
- **Export CSV / TXT** (in the project's `gnss/saidas/`, with a decimal point);
- **Send to the project points**: they come in as a "GNSS" import; sending again replaces it;
- **Send to SIGEF**: the σ and the method of each point; vertices created on those points take them (reload the SIGEF
  tab if it is open).

## Reference frames

- **RBMC:** result in SIRGAS2000, epoch 2000.4 (stations and base are taken through the session epoch with VEMOS).
- **ReNEP:** ETRS89 (PT-TM06) on the mainland; ITRF93/PTRA08 in Madeira and the Azores.
- **PPP:** SIRGAS2000 in Brazil and ETRS89 in mainland Portugal. The IGS final products come out months later; until
  then the rapid ones are used (a difference of millimetres).
