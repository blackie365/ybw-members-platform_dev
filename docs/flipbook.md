# Page-faithful flipbook

The flipbook shows the magazine exactly as it was designed in print — one image
per printed page — with page turning, zoom, thumbnails, deep links, a PDF
download and optional ad hotspots.

It is deliberately separate from the structured reader (`MagazineShell`), which
re-renders content from templates and therefore cannot preserve the print
layout. Keep the structured reader for search/SEO if you like; use the flipbook
when fidelity matters.

## 1. Export a screen PDF from InDesign

Do **not** publish the print master. Export a second, screen-only PDF from the
same document:

| Setting | Print master | Screen / flipbook |
|---|---|---|
| Colour | CMYK | sRGB |
| Resolution | 300 ppi | 150–200 ppi |
| Bleed / crop marks | Yes | No |
| Hyperlinks | optional | Yes |
| Target size | 50–200 MB | 5–15 MB |

The layout is identical; only the output settings differ.

## 2. Build the flipbook

```bash
pnpm magazine:pdf-to-flipbook path/to/ybw-october-2026.pdf \
  --slug=ybw-october-2026 \
  --title="Yorkshire BusinessWoman" \
  --label="October 2026" \
  --subtitle="The power of saying no" \
  --date=2026-10-16
```

Options: `--dpi`, `--width`, `--quality`, `--out`, `--no-text`, `--no-links`,
`--no-trim`, `--no-ad-slot`, `--ad-href`, `--ad-label`, `--slug`, `--title`,
`--subtitle`, `--label`, `--date`.

If the PDF is a print master with a TrimBox (3 mm bleed), the command crops to
the trim area automatically. Pass `--no-trim` to keep the full MediaBox.

Requires poppler on PATH: `pdfinfo`, `pdftoppm`, `pdftotext`
(`brew install poppler` / `apt install poppler-utils`).

### Converting a whole back catalogue

```bash
pnpm magazine:batch ~/Desktop/back-issues
```

Every `*.pdf` in the folder becomes `/magazine/flip/<slug>`. The slug comes from
the file name (`ybw_October_2026.pdf` → `ybw-october-2026`) and the issue label
is read from any month/year in it (`ybw_APRil-MAY_2026.pdf` → "April–May 2026").
Issues that already have a `manifest.json` are skipped, so the folder can be
re-run as new editions arrive. `--dry-run` prints the plan first.

### Getting the PDFs out of Issuu

Issuu does not expose the original PDF on the public document pages — only the
cover image is served publicly, every other page returns a ~4 KB placeholder to
anonymous requests. Don't buy a scraper: it gets those same placeholders.

As the publisher you can download the original upload from the dashboard:

1. Sign in and open <https://issuu.com/home/published>.
2. Select the publication, then click the icon just below the preview.
3. Choose **Download** — you get a PDF.

This works even for documents that are no longer visible to readers, as long as
you are signed in as the owner. Downloads are not enabled for readers on this
account, so the public pages have no download button — that setting is separate
from the owner's download.

Then drop the PDFs in one folder and run `pnpm magazine:batch <folder>`.

If a publication cannot be downloaded, the fallbacks in order of quality are:
the InDesign export, the PDF the print shop was sent, then Issuu support.

Output:

```
uploads/magazine-flipbooks/<slug>/
  manifest.json
  edition.pdf       print master (CMYK, with bleed) — archived
  edition-web.pdf   lightweight sRGB replica — used by the download button
  page-001.webp     full-size page render
  thumb-001.webp    small preview for the page grid and archive index
  ...
```

The screen PDF is rebuilt from the same trimmed page renders at 1000 px / JPEG
q70, which lands a 76-page issue at roughly 10–12 MB. Tune it with
`--web-width` and `--web-quality`, or skip it with `--no-web-pdf`.

By default the command writes to `public/uploads/magazine-flipbooks` (served by
Next in development). If `STORAGE_VPS_ROOT` is set it writes to
`$STORAGE_VPS_ROOT/magazine-flipbooks` instead, which is the production layout
where nginx serves `/uploads` from disk. Override with `--out`.

### Publishing from the admin panel

Editors do not need the CLI. Sign in as an admin and open
**Admin → Digital Editions** (`/admin/magazine/digital-editions`):

1. Export the issue PDF from InDesign (screen settings are enough; the print
   master works too).
2. Choose the PDF, enter the issue label, publish date and (optional) cover
   line. The slug is suggested from the label.
3. For image-only adverts, add their page numbers in **Ad page links** — one
   per line, e.g. `14 = https://advertiser.co.uk | Advertiser name`. A page
   with just a number gets the generic `/advertise` CTA; pages you leave out
   get no advert badge.
4. Press **Upload and publish**. The PDF is stored outside the public web root
   and a detached worker renders it in the background (typically 3–6 minutes).
   The page polls and shows the live conversion log.
5. The edition appears at `/magazine/flip` as soon as it finishes; the page also
   links straight to the viewer. Publishing the issue in the editor then makes
   `/new-edition` point its hero at the flipbook — matching is by slug, then by
   publish month.

One conversion runs at a time. Uploads are capped at 250 MB, jobs time out after
30 minutes, and a failed job leaves its source PDF and log in the jobs folder so
it can be diagnosed. The **Published editions** list on the same page can open or
delete an edition (deleting removes its page images and PDFs from the server).

Server requirements (one-time, already provisioned on the VPS):

- `poppler-utils` (`pdfinfo`, `pdftoppm`, `pdftotext`) on `PATH`.
- nginx `client_max_body_size` of at least 250 MB for the admin route.
- Job files live in `$STORAGE_VPS_ROOT/../flipbook-jobs` — beside, not inside,
  the publicly served `uploads` tree. Override with `FLIPBOOK_JOBS_DIR`.

## 3. Read it

- `/magazine/flip/<slug>` — the viewer
- `/magazine/flip` — all published flipbooks

Deep links: `/magazine/flip/<slug>?page=12`.

## 4. Links, adverts and the house CTA

### Printed links are made live automatically

Print PDFs carry no link annotations, so the pipeline reads the text layer and
rebuilds a hotspot around every printed web address, email and phone number.
That is on by default; `--no-links` turns it off. In the August–September 2026
issue it finds 19 links across 16 pages.

Hand-drawn hotspots go in `<issue folder>/hotspots.json`, keyed by page number
(they survive a re-run; the file is left in place):

```json
{
  "12": [
    {
      "x": 8,
      "y": 62,
      "width": 84,
      "height": 30,
      "href": "https://example.co.uk/offer",
      "label": "Lexus Leeds"
    }
  ]
}
```

You can also add `hotspots` to a page in `manifest.json` directly, but a re-run
regenerates that file and would drop the edit.

`x`, `y`, `width` and `height` are percentages of the page box. External links
open in a new tab. Hotspots sit above the page image and are included in the
page flip animation.

### Full-page adverts

Mark ad pages in `<issue folder>/ads.json`, keyed by page number:

```json
{
  "3": { "href": "https://chadwicklawrence.co.uk", "label": "Chadwick Lawrence" },
  "7": { "label": "Advertise here" }
}
```

- With an `href`, a badge in the page corner links to the advertiser.
- Without one, the page uses the **house CTA** (`--ad-href`, default
  `/advertise`), so unsold space still clicks through instead of being dead.
- Re-run the converter after editing `ads.json`; the file lives in the output
  folder and is left in place.

### Viewer ad slot

Every issue also gets a small, dismissible ad slot in the viewer chrome and the
archive, pointing at `/advertise` by default. That is sellable digital
inventory that does not depend on the printed pages. Configure it with
`--ad-href` / `--ad-label`, or omit it with `--no-ad-slot`.

## 5. Production notes

- The viewer and archive are normal routes (`/magazine/flip`,
  `/magazine/flip/<slug>`); deploy the edition folders to the storage root and
  they go live. `/new-edition` links its hero and archive cards to the matching
  flipbook automatically.
- Serve page images with long cache headers; they are immutable per issue.
- 72 A4 pages at 1600px / WebP q82 is typically 15–30 MB per issue, loaded
  lazily as the reader turns pages.
- The manifest is cached for 5 minutes (`revalidate = 300`); re-running the
  script replaces the folder contents in place.
- The viewer locks background scrolling while open and is a fixed overlay, so
  it works inside the existing site layout without a separate shell.

## 6. Not built yet

- Batch conversion of the 18-year archive.
- Per-issue analytics (page views, dwell time, hotspot clicks).
- Per-advertiser click reporting.
