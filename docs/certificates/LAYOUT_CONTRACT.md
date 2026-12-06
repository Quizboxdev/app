# Competition certificate fixture layout

The four masters use the millimetre view box `0 0 297 210` from the Certificate Design System Visual Reference R01. Coordinates start at the trimmed upper-left corner. The SVG contains the trimmed A4 landscape page. Production export will add the 3 mm bleed when required by the print provider. Keep essential content 12 mm inside trim. Reserve a 26 mm verification square.

## Masters

| ID | Master | Frame treatment |
|---|---|---|
| QBX-CERT-01 | Prestige Classic | Ivory stock, two fine ruled borders and formal corner brackets |
| QBX-CERT-02 | Modern Scholar | Cool white stock, teal angled edges and short accent rules |
| QBX-CERT-03 | Champions Collection | Midnight stepped frame surrounding an ivory centre |
| QBX-CERT-04 | Partnership Honours | Cool white stock, fine keyline and midnight corner tabs |

The four masters share the placement and alignment below. The palette, typefaces, award treatments and page geometry live in the versioned [tokens](../../lib/certificates/tokens.json). The template registry maps each ID to its frame, paper and ink.

## Elements

Text coordinates are baselines in mm. Both centre alignment and the intended ink are inherited unless a row specifies otherwise. The wording catalogue is controlled by award. Names are rendered as React text with Unicode preserved.

| Order | Element | X | Y | Bounds or size | Visibility and fitting |
|---|---|---:|---:|---|---|
| 1 | Paper | 0 | 0 | 297 × 210 | All masters |
| 2 | Decoration | Template-dependent | Template-dependent | Trim area | Each master selects its own vector frame |
| 3 | Sample label | 148.5 | 18 | Inter 3.2 | All fixtures |
| 4 | QuizBox logo zone | 148.5 or 78 | 26 | 50 × 12 | Centre in origin mode, left of centre in sponsored mode |
| 5 | Sponsor logo zone | 219 | 26 | 52 × 12 | Sponsored mode only |
| 6 | Sponsor account name | 219 | 43 | Inter 3.3 | Fictional account in fixture, approved snapshot in a later slice |
| 7 | Title | 148.5 | 56 | Cinzel Bold 8.7 | Fixed award title, one line |
| 8 | Award rule | 99 | 61 | 99 × 0.6 | Award finish |
| 9 | Award label | 148.5 | 69 | Inter Bold 5.4 | Explicit placement or participation |
| 10 | Presentation label | 148.5 | 80 | Inter 3.8 | All awards |
| 11 | Recipient | 148.5 | Around 101 | Playfair Display SemiBold 11 single-line, 8 multiline, 9 baseline spacing | Up to three lines. Wide lines use SVG text length to fit while preserving the spelling |
| 12 | Achievement wording | 148.5 | 119 | Inter 4.2 | Fixed statement by award |
| 13 | Competition title | 148.5 | 129 | Inter Bold 5.5 | Fictional fixture title |
| 14 | Activity, round and date | 148.5 | 138 | Inter 3.9 | Inter-school fixture and date stamp |
| 15 | Issuer line and label | 63 | 176 and 182 | 58 mm line, Inter Bold 4.1 | Typed Quiz Box Solutions. For QuizBox at baseline 173 |
| 16 | Award seal | 148.5 | 173 | 24 × 24 | Gold 3 stars, silver 2, bronze 1, four neutral colour accents for participation |
| 17 | Verification | 247 | 151 | 26 × 26, serial below at 183 | Marked QR placeholder and fictional serial. No endpoint encoded |

## Review before issuance

All 32 template, award and brand-mode configurations are available to platform administrators through the default-off fixture gallery. Review the shapes, hierarchy, name fitting, grayscale legibility and frame clearance. Font family tokens specify Inter, Cinzel, Playfair Display and IBM Plex Mono, loaded through Next.js with system fallbacks. Licensed static embedding and measured glyph metrics belong to the rendering slice.

Official logo geometry, verified palette values, signatory approval and the verification endpoint require owner input. The placeholder panels are empty of brand artwork by design. Sponsor asset fitting and ownership declarations require approved assets and later integration. No format export, production QR, printing claim, or percentage-based award is included in this fixture.

## Fixture validation

- Render tests cover 32 unique configurations, award stars, sponsor visibility, sample labels, issuer wording and Unicode text preservation. SHA-256 snapshots detect changes to the rendered SVG for each configuration.
- Chromium showed all 32 fixtures in a local harness at 1,038 px and 390 px wide without horizontal overflow. All four flagship frames and the three-line name treatment were inspected using system fallback fonts.
- The compiled Next.js fonts were also loaded in the harness. Playfair Display covered Ɛ, Ŋ, ɔ, É, the curly apostrophe and the non-breaking hyphen in the loaded Unicode ranges. No recipient block crossed its horizontal bounds or the achievement statement. At 390 px, all 32 cards stayed inside the viewport.
- Authenticated hosted review, grayscale printing, PDF embedding, production QR scanning and approved-brand matching remain open.
