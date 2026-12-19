# SIGEF

The SIGEF tab prepares the certification of rural properties in Brazil for INCRA: parcels, vertices with the accredited
professional's codes, adjoining owners, the official spreadsheet, the descriptions and the plans. The data are kept in
the project, in `sigef.json`.

## Before you start

1. Under **Accredited professional**, type the code (3 or 4 characters) and click **Save accredited professional**. The
   code and the counters (**Next M**, **P** and **V**) belong to this computer and apply to all projects: a number
   already given is never repeated.
2. Under **Property**, choose the **Coordinate system of the points** (for example SIRGAS 2000 / UTM 23S). Without it
   the program uses PT-TM06 and the points land in the wrong place.
3. Fill in the holder, the property name, the registry entry, the registry office CNS (the magnifier looks it up at the
   CNJ) and the municipality.
4. The survey points come from the project. **Import points…** adds a CSV/TXT; **Import sigmas…** reads the precisions
   from the GNSS or traverse processing report.

## Drawing the parcels

| Tool | What it does |
|---|---|
| ＋ New parcel (N) | click the vertices in order; click the first one (or Enter) to close |
| Adjoining owner (C) | choose sides of a parcel and say who adjoins it and the boundary type |
| Subdivide | splits a parcel by a line, by an area or into several lots along the frontage |
| Merge (U) | joins two neighbouring parcels into one |
| Registry | pastes the registry entry description (azimuths or bearings and distances), shows the closure and area and turns it into a parcel |
| Easement | draws the axis of a right-of-way; the strip has its own description and table |

Each vertex has a type (M, P or V), a positioning method and sigmas. Vertices that fall on a survey point are linked to
it. **Assign codes** gives the accredited professional's numbers to every vertex that has none yet; check the types
first, because numbers given are never used again.

The **Pending issues** box lists what is missing (codes, sigmas, adjoining owners, boundary types). Click a row to see
it on the map. Ctrl+Z undoes; **Save** (Ctrl+S) saves the property.

## Certified parcels

**Download from INCRA** fetches from the INCRA GeoPortal the parcels already certified within 5 km of the survey.
**Import file…** accepts the SIGEF shapefile, KML, GeoJSON or GeoPackage. A certified parcel can become an adjoining
owner or give its vertices to the project; **Pull from SIGEF** fetches its codes, altitudes and sigmas (SIGEF may ask
for its CAPTCHA).

## Outputs

Under **Outputs**, choose the parcels (**Generate for**) and click **Generate all**: the `.ods` spreadsheet (official
template), the description of each parcel (HTML, PDF and Word) and the plan (DXF to scale and PDF). There are also
**Spreadsheet only**, **Plan only**, **SIG-RI** (shapefile for the ONR Property Registry Map) and **Plan in layout**,
finished on the Layout page. Everything goes to the project outputs folder, under `SIGEF`.

The spreadsheet, descriptions and plans are always in Brazilian Portuguese, because they are documents for INCRA and
the registry office, whatever the program's language.

## Documents and return notices

- **Documents**: keep the data for applications and declarations and click **Generate documents…** to fill in your Word
  templates (`.docx` with fields such as `{{proprietario.nome}}`). The list of fields is in the window.
- **Return notice**: paste the text of the registry office notice (or open the PDF), split the requirements, see what
  the project already has for each one, write the answer (drafts are available, in Portuguese) and generate the reply
  letter in PDF and Word.
