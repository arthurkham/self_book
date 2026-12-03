# ADR-0002: Own admin UI kit on CSS Modules and design tokens

> Styles moved from plain CSS to SCSS modules on 2026-12-02 ([ADR-0003](0003-sass.md)); file names below follow the current state.

- Status: Accepted
- Date: 2026-12-02

## Context

By ticket 15a every admin screen existed, each with its own CSS: buttons, inputs, dialogs and badges were copied into four CSS Modules with slightly different sizes and colours, and six dialogs repeated the same `<dialog>` open/close code. The admin must look the same for every client (the client's brand styles only the public site), stay usable at 360px, and be easy to change in one place.

## Decision

- A small UI kit in `apps/web/src/components/admin/ui`, imported from its `index.ts`: `Button`, `Field` + `Input` / `Textarea` / `Select` / `Checkbox` / `Radio`, `Fieldset`, `Dialog` (+ `ConfirmDialog`), `Menu`, `Tabs`, `Segmented`, `Badge`, `Notice`, `Text`, `Code`, `useToast`, layout pieces (`PageHeader`, `Section`, `Panel`, `Stack`, `Inline`, `StickyActions`, `DescriptionList`, `List`, `RowList`, `SortableList`).
- Design tokens in `components/admin/ui/tokens.scss` (colour roles, 4px spacing scale, type scale, radius, control heights, focus ring, shadows, layers, motion), loaded only by the admin root layout. The public site keeps the overlay's `--brand-*` tokens.
- Screens never define their own buttons, inputs, colours or dialogs; their CSS Modules hold layout only and use tokens instead of raw values.
- Built on native elements (`<dialog>`, `<details>`, form controls) with CSS Modules — no component library, no CSS-in-JS, no Tailwind.
- A dev-only showcase at `/admin/ui` renders every component in its variants (404 in production).

## Consequences

- One place to change how the admin looks; consistent sizes (44px touch targets) and focus styles everywhere.
- Accessibility wiring lives in the components (`Field` links label, hint and error; `Dialog` handles Esc and its accessible name; `Menu` closes on outside click and Esc).
- Unifying the copies changed a few sizes slightly (e.g. secondary buttons 40 → 44px high).
- New admin UI needs a kit component first when no existing one fits.

## Revisit when

- The admin needs complex widgets (date range pickers, data tables, comboboxes) that would be costly to build well; then consider a headless library (e.g. React Aria) behind the same component interfaces.
