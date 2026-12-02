# ARBITRADE --- CLEAN LIGHT THEME

## Master Visual Implementation Specification for AI Coding Agents

**Repository:**
https://github.com/stannmoye/topscanner-wallet-fintech-v3-permanent-auto-trade\
**Production site:** https://stan.prod.page\
**Target branch:** `main`\
**Target theme:** `Clean Light`\
**Reference image:** The accompanying Arbitrade dashboard screenshot,
1154 × 1536 pixels.

------------------------------------------------------------------------

# 1. Mission and visual authority

Transform the existing Arbitrade application's **Clean Light theme** so
that its visual identity matches the attached reference screenshot as
closely as technically possible.

The screenshot is the primary visual authority, not merely inspiration.
Reproduce its visual language: bright white surfaces, deep financial
green, restrained gold accents, selective navy, professional typography,
realistic financial imagery, subtle borders, controlled shadows,
polished cards and a premium institutional-finance appearance.

**Required identity: PURE WHITE + PREMIUM FOREST GREEN + SELECTIVE
GOLD + PROFESSIONAL NAVY + REALISTIC FINANCIAL IMAGERY.**

Keep Arbitrade's existing page structure and actual content. The target
is the closest achievable visual match, not an unsupported claim of
pixel-perfect identity.

## What the screenshot defines

Use it as the authority for: - Colour palette and colour proportions. -
Backgrounds and gradients. - Typography and text hierarchy. - Card and
panel surfaces. - Borders, radii and shadows. - Buttons, tabs, badges
and selected states. - Icon treatment. - Financial and architectural
imagery. - Overall brightness, contrast and visual polish.

It does **not** authorise copying the reference's tender listings,
labels, numbers, business content, page arrangement or functionality
into Arbitrade.

------------------------------------------------------------------------

# 2. Strict scope: visual changes only

This assignment is exclusively a visual-design update to the existing
`Clean Light` theme.

## Preserve without modification

-   Customer and administrator functionality.
-   Authentication, login and session handling.
-   Database schemas, records and calculations.
-   APIs and integrations.
-   Navigation routes and sidebar menu items/order.
-   Existing page and component structure.
-   Forms, validation and submission behaviour.
-   Buttons, labels, handlers and actions.
-   Tables, financial records and real data.
-   Permissions and roles.
-   Theme selection and persistence.
-   Existing responsive behaviour.
-   Existing application content.

Do not remove, replace, rename, disable or simulate working features. Do
not invent balances, transactions, returns, customer records or other
financial data. Do not replace Arbitrade content with the tender content
in the reference. Do not redesign the page layout to copy the
reference's structure.

## Permitted changes

-   Clean Light CSS and theme tokens.
-   Clean Light-specific styling.
-   Font presentation, weights, sizes and line heights.
-   Visual-only image assets and their presentation.
-   Icon colours and visual treatment, without changing icon meaning or
    actions.
-   Borders, shadows, radii, gradients and surface colours.
-   Minor visual spacing refinements only when they do not change the
    established layout or information hierarchy.

Do not modify other themes or introduce a new theme engine.

------------------------------------------------------------------------

# 3. Repository inspection before editing

Before changing code:

1.  Inspect the latest `main` branch.
2.  Identify the existing theme architecture and how `Clean Light` is
    selected.
3.  Locate Clean Light variables, stylesheets, global CSS and
    component-level styles.
4.  Determine stylesheet import order and identify legacy declarations
    overriding the theme.
5.  Identify customer and administrator portal styling separately.
6.  Identify reusable design tokens and existing image assets.
7.  Map existing components to the visual elements in the reference.
8.  Record the original state of files to be changed.
9.  Preserve unrelated user changes. Never reset, overwrite or reformat
    unrelated files.

Verify the actual Clean Light selector before writing scoped rules. If
the project uses `:root[data-arb-theme="clean-light"]`, use it
consistently. Do not assume a selector without checking the code.

Use the existing architecture. Prefer updating existing theme variables
and scoped CSS over introducing new infrastructure.

------------------------------------------------------------------------

# 4. Master colour palette

These are target colour values. Use them consistently. The screenshot
remains the final authority for the relative amount, contrast and
placement of each colour.

## 4.1 Main white and neutral surfaces

  Purpose                         Hex
  ------------------------------- -----------
  Main application background     `#FEFEFE`
  Main content surface            `#FFFFFF`
  Secondary page background       `#FAFBFC`
  Soft content background         `#F7F9FB`
  Alternate section background    `#F4F6FA`
  Recessed surface                `#EEF2F5`
  Table header / subtle neutral   `#F5F8F6`
  Hover neutral                   `#F1F6F3`

The interface must remain predominantly white. Grey is for subtle
separation, not to make the application dull or dark. Do not use a dark
full-page background or a strong full-screen colour gradient.

## 4.2 Primary financial green

  Purpose                   Hex
  ------------------------- -----------
  Primary financial green   `#086B3B`
  Deep forest green         `#064225`
  Dark green                `#032A1B`
  Deepest green             `#021E16`
  Standard action green     `#078347`
  Medium green              `#109B55`
  Soft green                `#E9F5ED`
  Very light green          `#F2F9F4`
  Green border              `#B8DCC4`
  Green text                `#087344`

Green is the principal accent and interaction colour. Use it for primary
actions, selected navigation, selected tabs, positive indicators,
important financial highlights, security elements and key icons. Do not
make every card green; white remains dominant.

## 4.3 Gold and yellow accents

  Purpose       Hex
  ------------- -----------
  Main gold     `#D9A52B`
  Deep gold     `#B98416`
  Bright gold   `#F1C449`
  Soft gold     `#FFF4CD`
  Pale gold     `#FFFAE9`
  Gold border   `#E4C66C`
  Gold text     `#946500`

Gold is a restrained secondary accent. Use it for premium badges,
deadlines, selected secondary actions, security shields, small financial
highlights and subtle decorative details. Do not make the application
predominantly gold.

## 4.4 Professional navy and dark colours

  Purpose               Hex
  --------------------- -----------
  Deep navy             `#061629`
  Dark navy             `#0A1B30`
  Secondary navy        `#10263D`
  Dark financial card   `#03251C`
  Primary text          `#17212B`
  Secondary text        `#3D4B55`

Navy provides selective contrast. Use sparingly for premium components
and intentional dark emphasis. The theme must still read as light.

## 4.5 Blue accents

  Purpose          Hex
  ---------------- -----------
  Financial blue   `#1976C5`
  Bright blue      `#2189DA`
  Soft blue        `#EAF4FC`
  Pale blue        `#F2F8FD`
  Blue border      `#C9DDEB`

Use blue for informational elements and secondary metrics, not as a
competing primary brand colour.

## 4.6 Text palette

  Text category            Hex
  ------------------------ -----------
  Main headings            `#101820`
  Secondary headings       `#24313A`
  Body text                `#27333B`
  Secondary descriptions   `#53616C`
  Muted text               `#74818A`
  Placeholder text         `#89939C`
  Text on green or navy    `#FFFFFF`
  Gold-highlighted text    `#92630A`

Maintain accessible contrast. Do not use pale grey text on white if it
becomes difficult to read. Do not leave white text on white surfaces or
dark text on dark surfaces.

------------------------------------------------------------------------

# 5. Typography system

Preferred font: **Inter**.

Fallback:
`Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`

Use an existing bundled font if Inter is already available. Do not
introduce an unreliable remote font dependency.

The typography must feel like professional banking and institutional
investment software: clean, confident, compact and readable.

  ------------------------------------------------------------------------
  Text type                                   Weight Treatment
  --------------------- ---------------------------- ---------------------
  Main page heading                         700--750 `#101820`, strong
                                                     hierarchy

  Section heading                           650--700 `#17212B`

  Card heading                              600--700 `#17212B`

  Body text                                 400--500 `#27333B`

  Field/category label                      600--700 `#46545D`, uppercase
                                                     where appropriate

  Financial figures                         700--800 `#101820`, tabular
                                                     numerals

  Supporting                                400--500 `#64717A`
  description                                        

  Placeholder                                    400 `#89939C`
  ------------------------------------------------------------------------

Use clear line heights, restrained letter spacing and consistent heading
hierarchy. Avoid decorative serif, handwritten or playful fonts.
Preserve the existing typography hierarchy; improve its visual execution
rather than changing the information structure. Use tabular numerals for
balances, amounts, rates and statistics where supported.

------------------------------------------------------------------------

# 6. Header and brand area

Apply the reference's clean, bright professional appearance to the
existing header.

-   Background: `#FFFFFF`.
-   Bottom border: `1px solid #E5EAF0`.
-   Shadow: `0 3px 14px rgba(15, 23, 42, 0.045)`.
-   Main text: `#17212B`.
-   Brand accents: deep financial green.
-   Live/ready indicators: green with white text.
-   Notification counter: restrained red, approximately `#DC3545`.
-   Profile/account details: charcoal text with muted secondary labels.

Keep the original logo and brand identity. Do not invent or replace the
logo. Preserve proportions and transparency. Keep notification, profile
and header controls working exactly as before.

------------------------------------------------------------------------

# 7. Sidebar navigation

The reference uses a white sidebar and a distinctive deep-green selected
state.

## Sidebar surface

-   Background: `#FFFFFF`.
-   Separating border: `1px solid #E5EAF0`.
-   Shadow: very subtle, approximately
    `0 3px 18px rgba(17, 54, 37, 0.035)`.

## Normal menu items

-   Text: `#35424B`.
-   Icons: `#485660`.
-   Background: transparent.
-   Hover background: `#F1F6F3`.
-   Border radius: approximately `10px`.

## Active menu item

Use: `linear-gradient(110deg, #087E43 0%, #034B2D 100%)`

-   Text: `#FFFFFF`.
-   Icon: `#FFFFFF`.
-   Border: coordinated green.
-   Shadow: subtle green shadow, not a glow.

The selected item must be immediately recognisable.

## Sidebar group labels

-   Uppercase where appropriate.
-   Weight: 700.
-   Colour: `#27343B`.
-   Small but readable typography.

## Existing security/promotional card

If the existing sidebar contains a security or promotional card, style
it as: `linear-gradient(145deg, #075B36, #02271A)`

-   Heading and body: white.
-   Supporting text: pale green/white.
-   Shield/security illustration: gold.
-   CTA: `linear-gradient(110deg, #F2CB55, #DCA321)`.
-   CTA text: `#243024`.

Do not add sidebar features or alter menu content.

------------------------------------------------------------------------

# 8. Financial summary cards

Use a deliberate mixture of white, green, navy and gold surfaces. Do not
make every card identical.

## Premium dark-green card

-   Background: `linear-gradient(135deg, #063C27, #021F17)`.
-   Main text: `#FFFFFF`.
-   Secondary text: `#C6E3D1`.
-   Icons: gold or pale green.
-   Use for the most important existing financial totals or priority
    indicators.

## Standard white card

-   Background: `#FFFFFF`.
-   Border: `1px solid #E3E9E6`.
-   Text: `#15221B`.
-   Shadow: `0 6px 18px rgba(16, 44, 29, 0.055)`.

## Soft-green card

-   Background: `linear-gradient(135deg, #F2F9F4, #E7F3EB)`.
-   Border: `1px solid #C8E3D0`.
-   Text: `#173D28`.

## Gold-accent card

-   Background: `#FFFFFF`.
-   Border: `1px solid #E4C66C`.
-   Text: `#18231D`.
-   Gold used only for meaningful emphasis.

## Blue-accent card

-   Background: `#F3F8FD`.
-   Border: `1px solid #C9DDEB`.
-   Text: `#172B3B`.

## Icon treatments

-   Pale green icon background: `#E7F3EB`.
-   Pale gold icon background: `#FFF4CD`.
-   Pale blue icon background: `#EAF4FC`.
-   Use strong matching foreground colours.
-   Avoid oversized cartoon icons.

------------------------------------------------------------------------

# 9. Hero sections and financial imagery

This is a major visual feature of the supplied reference.

Where the existing application has a hero, welcome panel or promotional
visual area, use a bright premium financial presentation.

The reference's visual language includes bright sky and light
backgrounds, modern glass skyscrapers, international financial-district
architecture, green financial-growth accents, a restrained gold
upward-trajectory detail and clean foreground typography.

## Hero surface

Use a light treatment such as:
`linear-gradient(110deg, #FFFFFF, #F5F9FC)`

Keep the background bright.

## Image subject and composition

Prefer high-quality, realistic imagery showing: - Modern international
financial districts. - Professional glass skyscrapers. - Corporate
architecture. - Modern city skylines. - Clean blue skies. - Relevant
investment and finance environments.

Where the existing layout allows, position the main skyline image toward
the right side of the hero, leaving clear space for text on the left.

A growth-arrow illustration may use green and gold, but it must be
restrained, clean and professional, not cartoonish.

Use transparent image assets where they integrate better. Use
`object-fit: cover` or `contain` according to the asset and existing
component.

## Image quality and asset handling

-   Use high-resolution, properly licensed or bundled assets.
-   Prefer stable local assets over fragile external URLs.
-   Avoid watermarks, distorted architecture and AI-generated
    pseudo-text within images.
-   Avoid random city photos behind every card.
-   Do not use images that make text unreadable.
-   Do not replace meaningful existing product or customer imagery
    unless the replacement is appropriate to the same content.

If the product has no hero image area, do not force a new layout or
insert an unrelated image. Apply the reference treatment to the existing
visual area.

------------------------------------------------------------------------

# 10. Tabs and category navigation

For existing category tabs and workspace navigation:

## Normal tab

-   Background: `#FFFFFF`.
-   Border: `1px solid #E5EAF0`.
-   Text: `#37434B`.
-   Hover background: `#F3F7F5`.
-   Hover border: `#C7DBCE`.

## Selected tab

-   Background: `#075A36` or `#064225`.
-   Text: `#FFFFFF`.
-   Border: coordinated green.
-   Shadow: subtle.

Keep tab labels, order, navigation and behaviour unchanged.

------------------------------------------------------------------------

# 11. Search bars, filters and input fields

Apply the same visual identity to existing search fields, dropdowns,
selects and filters.

## Normal field

-   Background: `#F5F7FA`.
-   Border: `1px solid #DFE5EA`.
-   Text: `#27343C`.
-   Placeholder: `#89939C`.
-   Border radius: approximately `11px`.

## Focused field

-   Background: `#FFFFFF`.
-   Border: `#087344`.
-   Focus ring: `0 0 0 3px rgba(8, 115, 68, 0.14)`.

## Dropdowns

-   White background.
-   Dark readable text.
-   Clean neutral border.
-   Subtle shadow.
-   Green selected state.

Search icons should be charcoal or green. If an existing filter action
deserves emphasis, a gold treatment may be used:
`linear-gradient(110deg, #F4CD58, #E2AD30)`

Text: `#27301D`.

Do not change input names, validation, form submission, filtering or
dropdown behaviour.

------------------------------------------------------------------------

# 12. Tables and data containers

Existing tables must look like professional banking interfaces.

## Table container

-   Background: `#FFFFFF`.
-   Border: `1px solid #E4EAE7`.
-   Radius: approximately `14px`.
-   Subtle shadow.

## Table headings

-   Background: `#F5F8F6`.
-   Text: `#35443D`.
-   Weight: 700.
-   Uppercase only where appropriate.

## Table rows

-   Background: `#FFFFFF`.
-   Bottom border: `1px solid #EDF0EF`.
-   Text: `#27343C`.
-   Optional alternating surface: `#FFFFFF` and `#F8FAF9`.

## Hover

-   Background: `#F0F7F2`.

## Status badges

  Status                Background   Text
  --------------------- ------------ -----------
  Successful/complete   `#E8F5EC`    `#087344`
  Pending/upcoming      `#FFF5D8`    `#956600`
  Informational         `#EAF4FC`    `#176B9A`
  Failed/rejected       `#FCEDEC`    `#AD322A`

Use compact, consistent status badges. Preserve actual status and data.

------------------------------------------------------------------------

# 13. Buttons

Button appearance must be consistent across both portals.

## Primary green button

-   Background: `linear-gradient(110deg, #087A43, #034E2E)`.
-   Text: `#FFFFFF`.
-   Border: `1px solid #086B3B`.
-   Weight: 650--700.
-   Radius: approximately `10px`.
-   Shadow: `0 5px 14px rgba(8, 107, 59, 0.15)`.
-   Hover background: `#0A8A4C`.

## Secondary button

-   Background: `#FFFFFF`.
-   Border: `1px solid #D6DFDA`.
-   Text: `#243B2E`.
-   Hover background: `#F1F7F3`.

## Gold button

-   Background: `linear-gradient(110deg, #F2CA52, #DDA322)`.
-   Text: `#26311F`.
-   Border: `1px solid #D8A72F`.

## Dark premium button

-   Background: `#061C16`.
-   Text: `#FFFFFF`.
-   Use sparingly.

Keep button sizes, labels, click handlers, keyboard behaviour and
actions intact. Do not turn functional buttons into decorative elements.

------------------------------------------------------------------------

# 14. Panels, borders, radii and shadows

Use a unified surface system.

## Standard panel

``` css
background: #FFFFFF;
border: 1px solid #E3E9E6;
border-radius: 14px;
box-shadow: 0 7px 22px rgba(16, 61, 39, 0.055);
```

## Premium light panel

``` css
background: linear-gradient(145deg, #FFFFFF, #F5F9F6);
border: 1px solid #DCE8E0;
```

## Featured dark-green panel

``` css
background: linear-gradient(135deg, #073D29, #03251B);
color: #FFFFFF;
```

Use gold details such as `#E6BD49` only where appropriate.

Avoid thick black borders, excessive outlines, heavy drop shadows and
inconsistent corner radii. The interface should feel refined and
coherent.

------------------------------------------------------------------------

# 15. Background decoration and gradient discipline

The reference uses subtle gradients, not aggressive effects.

Use: - White-to-light-grey for ordinary sections. - White-to-light-green
for positive financial sections. - Deep-green gradients for selected
premium surfaces. - Gold gradients for small highlights and premium
indicators.

Avoid: - Full-screen neon gradients. - Purple/pink colour
combinations. - Heavy glowing borders. - Excessive glassmorphism or
blur. - Multiple competing gradients. - Unnecessary decorative
circles. - Gaming-inspired lighting. - Effects that reduce text
contrast.

Professional financial software is the target.

------------------------------------------------------------------------

# 16. Iconography

Use one consistent professional outline icon family. Prefer the existing
project's icon library or Lucide-style icons.

Icons must be clean, recognisable, consistent in stroke weight,
correctly aligned and appropriately sized.

Colour guidance: - Green: primary financial actions. - Gold:
premium/security highlights. - Blue: informational content. - Charcoal:
normal navigation. - White: icons on dark-green buttons or cards.

Do not introduce emoji icons or mismatched icon families. Preserve
existing icon meaning and functionality.

------------------------------------------------------------------------

# 17. Consistency across customer and administrator portals

Do not stop after styling the home dashboard.

Review all existing pages and apply the same Clean Light design language
to: - Customer home dashboard. - Account and profile pages. - Wallet
pages. - Deposit pages. - Withdrawal pages. - Transaction histories. -
Investment pages. - Trading pages. - Financial summaries. - Support
pages. - Notifications. - Security pages. - Settings. - Administrator
dashboard. - Administrator financial controls. - Administrator customer
management. - Administrator reports. - Administrator settings. - Dialogs
and modals. - Dropdowns and popovers. - Forms and tables.

Every page must look as if it belongs to the same financial institution.

Check for legacy dark backgrounds, hard-coded colours, invisible white
text, old black buttons and inconsistent card surfaces. Correct only the
Clean Light presentation.

Do not change other themes.

------------------------------------------------------------------------

# 18. Responsive presentation

Preserve the application's current responsive layout and behaviour.

The reference image is the desktop visual authority. For smaller
screens, retain the application's existing responsive component
arrangement while preserving the same colour relationships.

Check desktop, laptop, tablet and mobile.

Do not introduce horizontal overflow. Do not clip cards, text or images.
Do not hide existing navigation or information simply to simplify the
design. Keep all existing responsive interactions working.

------------------------------------------------------------------------

# 19. Technical implementation rules

1.  Use the existing theme architecture.
2.  Verify the actual Clean Light theme selector before writing scoped
    rules.
3.  Prefer semantic CSS variables and existing theme tokens.
4.  Scope all changes to Clean Light.
5.  Do not accidentally alter other themes.
6.  Avoid duplicate selectors that fight existing styles.
7.  Avoid indiscriminate `!important`; use specific selectors when an
    existing declaration must be overridden.
8.  Do not modify business logic, APIs, authentication, data models or
    event handlers.
9.  Do not replace real content with mock data.
10. Keep CSS maintainable and group rules by component or purpose.
11. Keep assets local and stable where practical.
12. Preserve accessibility, keyboard focus and readable contrast.
13. Preserve all unrelated existing work.
14. Review the final diff and ensure it contains only authorised visual
    changes.

If a visual element cannot be styled without changing functionality or
structure, do not make an unapproved structural change. Document the
limitation and choose the closest presentation-only solution.

------------------------------------------------------------------------

# 20. Mandatory browser-based visual inspection

Writing CSS is not completion. You must inspect the rendered
application.

## Access and authentication

Use the authorised browser session and existing test/production access
supplied by the project owner. Do not expose credentials in source code,
commits, screenshots, logs or documentation. Do not hard-code
credentials or bypass authentication.

If access is unavailable, report the blocker honestly. Do not claim to
have logged in or inspected a page that you did not access.

## Inspect both portals

-   Log in to the customer portal using authorised access.
-   Open the actual customer dashboard.
-   Inspect multiple customer pages.
-   Log in to the administrator portal using authorised access.
-   Open the actual administrator dashboard.
-   Inspect multiple administrator pages.
-   Check modals, dropdowns, forms, tables and menus.

## Screenshot comparison

Keep the supplied 1154 × 1536 reference screenshot available throughout
the work.

Capture screenshots at the same viewport dimensions when possible.
Compare: 1. Overall white-background proportion. 2. Forest-green
intensity and distribution. 3. Dark premium card treatment. 4. Gold
accent distribution. 5. Header appearance. 6. Sidebar appearance. 7.
Financial summary cards. 8. Search and form surfaces. 9. Text colour,
hierarchy and readability. 10. Image quality, composition and placement.
11. Borders, radii and shadows. 12. Overall brightness, contrast and
polish.

Use screenshot overlays or image-difference analysis where available.
Check the actual application at its normal desktop viewport as well as
the reference dimensions.

After each major correction, capture and inspect another screenshot. If
a section is too dark, too grey, too blue, too yellow, too colourful or
visually inconsistent, correct it and inspect again.

Do not claim a 100% match merely because the result looks attractive.
State what was compared and any remaining differences.

------------------------------------------------------------------------

# 21. Acceptance checklist

The task is complete only when all applicable criteria are met:

-   [ ] Existing application structure is preserved.
-   [ ] Existing customer and administrator functionality is preserved.
-   [ ] Clean Light is predominantly white.
-   [ ] Deep financial green is the dominant accent.
-   [ ] Gold is used selectively.
-   [ ] Navy appears only in intentional premium components.
-   [ ] Text is readable and consistently coloured.
-   [ ] Existing cards use professional white or appropriately
    highlighted surfaces.
-   [ ] Header and sidebar follow the reference's visual identity.
-   [ ] Existing hero/visual areas use suitable premium financial
    imagery where appropriate.
-   [ ] Buttons, tabs, filters, forms, tables and badges are visually
    consistent.
-   [ ] Customer and administrator pages share the same design language.
-   [ ] No legacy dark styling leaks into Clean Light.
-   [ ] Responsive layouts remain functional.
-   [ ] Other themes remain unchanged.
-   [ ] No mock financial data or fake functionality has been
    introduced.
-   [ ] Browser screenshots have been captured and reviewed, or the
    access limitation has been explicitly reported.
-   [ ] Final diff contains only authorised visual changes.

------------------------------------------------------------------------

# 22. Git workflow and delivery

Work directly in the existing repository.

1.  Fetch and inspect the latest `main`.
2.  Preserve unrelated changes.
3.  Make only the required visual modifications.
4.  Review the exact changed files.
5.  Confirm functionality and other themes were not changed.
6.  Run relevant build, lint or validation commands where available. Do
    not conceal failures.
7.  Inspect the rendered application in a real browser.
8.  Commit the completed changes.
9.  Push the commit to `main`, unless repository policy requires a pull
    request.
10. Report the commit SHA and changed-file list.
11. Provide before/after screenshots.
12. State which customer and administrator pages were inspected.
13. State clearly whether build validation and visual comparison passed.
14. Report any remaining limitations honestly.

Never claim to have committed, pushed, logged in, tested or visually
verified anything unless the operation actually succeeded.

------------------------------------------------------------------------

# 23. Final directive

The attached screenshot is the visual standard. Do not treat it as a
loose suggestion.

Reproduce its visual identity as faithfully as possible while preserving
Arbitrade's existing application structure, real content and
functionality.

The required identity is:

**PURE WHITE + PREMIUM FOREST GREEN + SELECTIVE GOLD + PROFESSIONAL
NAVY + REALISTIC FINANCIAL IMAGERY.**

The application must look brighter, more professional, more
institutional and more financially sophisticated.

Avoid childish design, excessive decoration, overly colourful
backgrounds, random imagery and unnecessary visual experiments.

Do not change functionality. Do not redesign the page structure. Do not
alter other themes.

Concentrate entirely on making the existing Clean Light theme look as
close as technically possible to the supplied reference.

The final result should look as though Arbitrade was originally designed
using the same visual design system as the reference image.

**Visual verification is mandatory. A code-only implementation without
rendered browser inspection is not a completed delivery.**
