# UI assets and rights

All assets are bundled with the app. AFTERLIGHT loads no external images, fonts or scripts at runtime.

| Asset | Source | Status |
|---|---|---|
| `src/assets/art/evening-clouds.webp`, shown for **OBJ-SYN-01 "Evening Clouds"** | **AI-generated with Google Gemini** for this project; selected and approved by the AFTERLIGHT project lead. 1152 × 864 px, 4:3, WebP with an embedded colour profile only (no EXIF or XMP). SHA-256 `38787b8f…218ff`. | Fictional demonstration artwork. |
| `src/assets/art/coastal-fog.webp`, shown for **OBJ-SYN-02 "Coastal Fog"** | **AI-generated with Google Gemini** for this project; selected and approved by the project lead. 1152 × 864 px, 4:3, WebP with an embedded colour profile only. SHA-256 `e4b9b7c1…6bdb2`. | Fictional demonstration artwork. |
| Placeholder illustrations for OBJ-SYN-03 … 06 (`src/Artwork.tsx`) | **Original** inline SVG drawn for AFTERLIGHT. | Placeholders. They are labelled as placeholders for screen readers and don't reproduce any existing work. |
| Display names (`forge-app/src/presentation.ts`) | Invented titles for the synthetic records, for example Evening Clouds, Coastal Fog and Willow Study. Exhibitions: Light and Weather, Partner Loan, Watercolour Survey. | Fictional. Shown as "fictional work" with the internal record id. **No artist, date, accession number, owner or provenance.** |
| Fonts: Newsreader, Inter, IBM Plex Mono (`@fontsource`) | Open-source font packages | SIL Open Font License 1.1, bundled. |

## What the artwork is not

- **Not historical.** The two watercolours are not historical works and are not reproductions of any existing painting.
- **Not catalogued or owned.** They are not public-domain museum images and do not belong to any museum or collection.
- **Not linked to real records.** Their exposure histories, allowances and loans are part of the synthetic demonstration dataset.

AFTERLIGHT makes no claim of authenticity, ownership or provenance for them. The interface says "fictional work" beside each title. The alt text describes each image as a fictional AI-generated watercolour, and the top bar discloses "Synthetic demonstration dataset · Illustrative artwork".

## How the images are used

- **Bundling.** `src/catalogue.ts` maps each image to its record id; Vite bundles and hashes the file into `forge-app/static/afterlight/assets/`.
- **No processing.** The files are bundled byte-for-byte as supplied, with no re-encoding, so the original colours and texture are kept.
- **Framing.** `Artwork` (`src/Artwork.tsx`) shows each image whole at 4:3, without cropping. The frame has a thin neutral border, a modest ivory mat and a hairline at the sight edge. It is about 236 px wide in the recovery workspace and about 132 px beside the text on narrow screens.
- **Presentation only.** The solver, stored scenario, evidence digests and plan ids use the internal record ids. Images and names never reach the calculation.

## Adding or replacing an image

1. **Format:** WebP or JPEG in sRGB, 4:3 landscape, about 1152 × 864 to 1200 × 900 px, ≤ 250 KB.
2. **Location:** put it in `src/assets/art/` and map it in `src/catalogue.ts` with descriptive alt text.
3. **Documentation:** record its source and status in the table above.
4. **Honesty:**
   - For real museum images, use only public-domain or explicitly open-access files, and record the source URL, credit line and licence.
   - Never pair a real image with invented attribution or provenance.
   - Never present synthetic exposure records as belonging to a real work.
