# Q-Badge design contract (Phase 06)

This package is a visual foundation only. The gallery is deliberately marked `DESIGN PREVIEW — NOT AN AWARD` and is available only to platform administrators when `flags.league_badge_design_v1` is enabled.

## Deterministic preview states

- No rank: `UNRANKED` (neutral/locked).
- Rank greater than 40: `CONTENDER` (neutral, not yet qualifying).
- Ranks 40–11: `QUALIFYING`, with cumulative red, yellow and green bars at 40, 30 and 20.
- Ranks 10–4: `ELITE`, with all four rank colours.
- Ranks 3–1: `CHAMPIONSHIP`, with one, two or three stars respectively.

The material mapping is Bronze for class, Silver for school, Gold for region or national subject, and Diamond for national overall. This is a presentation contract, not an issuance rule.

The token source defines 24px, 48px and 96px sizes, light/dark colour pairs, and a zero-duration reduced-motion treatment. Final logo artwork and owner approval remain open decisions; the inline SVG is a labelled placeholder and is not a production award asset.
