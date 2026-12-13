# Sanket design system: paper and instruments

The interface is printed paper with navy instruments set into it.

- **Paper** (`--color-paper` #FBFAF6) holds records: tables, sources, forms and lists. Ink is the brand navy #14213D.
- **Instruments** are the things that tick: the wall map, an incident's clock, the replay player. They are navy glass. Put
  the class `night` on the container and every colour token flips for what is inside, so the same component works in both.
  Use at most one instrument per screen, at the top, as the thing the screen is about.
- **Signal orange** (#E8833A, `accent`) marks what is live or next: a running second, the playhead, the next clock stage,
  the chosen map layer. As a button it is used only for Play. Main actions are ink (`btn-primary`).

## Type

One family in three scripts: Anek Latin, Anek Odia and Anek Devanagari (Ek Type), so an alert reads alike in English, Hindi
and Odia. The width axis does the work a second family would do:

| Role | Setting |
|---|---|
| Clock, big figures | `figure` class (75% width, weight 600, tabular), sized with `text-[38px]` to `text-[80px]` |
| Page title | `PageHeader`: 40px, weight 640, 87.5% width |
| Section title | `Section`: 20px; `Panel` title 17px; both 87.5% width (the `h2` default) |
| Body | 15px/22px, 16px/26px for reading text, kept under about 72 characters a line |
| Meta | 13px `text-muted` or `text-faint` |

No all-caps labels, no labels stacked above headings, no monospace for data.

## Surfaces and lines

- `Section` (no box) is the default region on paper. Space separates sections: 40px between, 12px under a title.
- `Panel` is a white sheet with one hairline. Use it only for a group that must hold together (a form, a table, a list).
  Never put a sheet inside a sheet. Sibling sheets in a row are equal in height.
- Inside an instrument, cards are `rounded-[14px] bg-card` with no border.
- Radii follow hierarchy: instrument 20px, sheet and card 14px, control 10px, chip 6px, provenance tag a full pill.

## Provenance (rule 1 of CLAUDE.md)

`DataBadge` shows it everywhere: **Real** is a pill with a filled dot; **Simulated** is a pill with a hatched square.
A simulated region can also carry the class `hatch` (the same hatch, faint) as its ground. Put one badge per region, in
its title row, not one per line inside it.

## Status

Severity (`SeverityTag`) is a square-cornered chip with an icon and the word. Readiness (`BandTag`) is a gauge dot (full,
half, empty) and the word. Never colour alone.

## Controls

| Class | Use |
|---|---|
| `btn btn-primary` | the main action of a region |
| `btn btn-quiet` | a second action |
| `btn btn-ghost` | a third, quiet action |
| `btn btn-accent` | Play, nothing else |
| `btn-sm` | 32px tall, for dense rows |
| `field` | inputs, selects and text areas |
| `seg` | a choice among a few (`aria-pressed` or `aria-selected`) |
| `link` | inline links |

## Focus: lead with one thing, fold the rest

A screen leads with one thing in its first view (the map, the replay stage, a form, a list of tasks). Under it sit a
few groups, each folded to a title and one key fact. Reading is offered, never pushed:

| Kit (`components/Focus.tsx`) | Use |
|---|---|
| `ReadingGroup` | a folded group: title, one key fact, chevron. `variant="inline"` inside a sheet |
| `Tabs`, `TabPanel` | one panel at a time on a dense record (the incident page) |
| `InfoTip` | one or two sentences behind a small "i" button |
| `CountUp` | every big number runs to its value, so a change is seen |

Motion answers a change or marks the one entrance of a screen: `rise` (staggered with `--i`), `caption-in`, `fade-in`,
`pop`, `ring-out` (a value that just changed), `draw` (a bar drawing itself). The map's pulse is the only loop.
Everything stops under reduced motion.

## Words

Name things by what the user does. One sentence of lead per page at most. An explanation that only a curious reader
needs goes into a `<details>` disclosure, not onto the page. Empty states say what to do next.
