# AFTERLIGHT: asset provenance

Every asset is bundled with the app. At runtime AFTERLIGHT loads no external images, fonts or scripts. Full technical details, including file hashes, are in [ui/ASSETS.md](ui/ASSETS.md).

| Asset | Origin | Status |
|---|---|---|
| **Evening Clouds** (`ui/src/assets/art/evening-clouds.webp`, record OBJ-SYN-01) | AI-generated with Google Gemini for this project; selected by the project lead | Fictional demonstration artwork |
| **Coastal Fog** (`ui/src/assets/art/coastal-fog.webp`, record OBJ-SYN-02) | AI-generated with Google Gemini for this project; selected by the project lead | Fictional demonstration artwork |
| Harbour at Dusk (OBJ-SYN-03), Willow Study (OBJ-SYN-04), Mill Interior (OBJ-SYN-05), Figure Studies (OBJ-SYN-06) | Original inline SVG placeholders drawn for AFTERLIGHT (`ui/src/Artwork.tsx`) | Labelled as placeholders for screen readers |
| Titles, exhibitions (Light and Weather, Partner Loan, Watercolour Survey), histories, allowances, loans | Invented for the synthetic fixture | Fictional; no artist, date, accession number, owner or provenance |
| Fonts: Newsreader, Inter, IBM Plex Mono | `@fontsource` packages | SIL Open Font License 1.1, bundled |
| Issue-panel icon | Atlassian's standard Forge issue-panel icon URL, set in `manifest.yml` | Platform asset |

## What is not claimed

- **Not historical.** The artworks are not historical works and not reproductions of any existing work.
- **Not owned.** They are not public-domain museum images and belong to no museum.
- **Not real records.** Their exposure records are synthetic.

The interface says "fictional work" beside each title. The top bar reads "Synthetic demonstration dataset · Illustrative artwork".

## Exported records

The downloaded decision record embeds the bundled artwork image as a data URI, with its alt text. It uses system fonts, and contains no other files or references.
