# Dashboard extensions

`ham2k-custom-text` provides the text panel, and `ham2k-rotator` the Rotator
panel: the station's rotators on a map of the world centred on it, turned with
a click, which the app ships pre-loaded and updates from the catalog. Needs
extension API 23. `ham2k-band-scope` is the Band Scope panel, a radio's
spectrum and waterfall with the band plan and the spots on the band, also
pre-loaded; it draws the plan `ham2k-band-plan` (under `spots/`) gives as band
annotations. A pane can draw its radio through one of the station's SDRs or a FlexRadio its
Spectrum from setting picks (`$core.scopes`), which follows the radio's dial while the pane is shown.
Band Scope needs extension API 31, Band Plan 20. The `ki2d-` panels live here
rather than being bundled into HaLo — three SVG reference panels, and a rate
chart, a band map, a contest map and a live scoreboard drawn as the app's native panel scenes:

- `ki2d-weather-panel`: forecast, hourly inspection and weather icons.
- `ki2d-solar-panel`: solar conditions, propagation, MUF and foF2 from the
  nearest ionosonde (KC2G), and history charts, each row and the theme chosen
  per placement.
- `ki2d-radio-panel`: a radio front panel, including Modern/LCD displays, radio
  selection, tuning, connection controls and received-signal metering.
  Its manifest declares `requiresRadioWrite`: the host refuses the radio
  calls to an extension that does not, and names the claim at install.
- `ki2d-rate-chart`: QSO rates over the trailing 10 and 60 minutes and the
  last 10 contacts, with peaks, lows, a rate goal, and a chart per operator
  for multi-operator stations.
- `ki2d-band-map`: the spots on a band along a scale of its frequencies, with
  what is marked on the band among them (the operator's band tags, other
  extensions' notes), over the radio's band scope where it is on the band,
  zoomed and scrolled natively; a click puts the station into the logging
  fields, and a click on the scope tunes the radio at the app's own step.
  Each map follows the radio its Radio setting names (`$core.radioChoices`):
  the one being logged on, SO2R's Radio B, or one of the station's; a click
  on a map following a radio no one logs on tunes that radio alone. Its
  Spectrum from setting draws that radio through an SDR or a FlexRadio
  (`$core.scopes`) while the radio is on the map's band, and each setting's
  description says what it holds. Needs extension API 31.
- `ki2d-contest-map`: the last hour's contacts on the station's band, a dot
  apiece on the app's `map` control, fading with age, the newest larger, a
  colour for each band, and a smaller dot for each spotted station not yet
  worked. Under SO2R, Radio B's band too. The bands come from each radio's
  dial (`requiresRadioRead`), or with no radio from the logging fields. In
  an ARRL Sweepstakes operation it frames the sections and shades the worked
  ones with a picture it draws itself (`src/shading.ts`), from outlines that
  `tools/arrl-sections.mjs` builds out of Census counties and Natural Earth.
  Needs extension API 25 (the `map` control); naming a section under a
  resting pointer takes the map's `dwell`, from API 28, which an older app
  ignores.
- `ki2d-contest-live-scoreboard`: the station's place on Contest Online
  ScoreBoard among as many stations around it as the pane has room for,
  read from the board's pages, and an assistant that posts the operation's
  score there every 2, 3 or 5 minutes. Posting needs the app to share its
  scores (`ctx.getScores`, planned for extension API 28).

The weather, solar, rate, band map and scoreboard panels each offer a theme per placement —
Automatic, Light, Dark or Teal — from `packages/lib-panel-themes`.

Three more panels are written by km4be in this fork, and published to the catalog under their own keys:

- `km4be-fuzzy-search`: a markdown panel. Type part of a callsign and it lists the stations in the current
  operation's log that contain it, as a table with one row each and the matching letters in bold. It is view
  only, since a panel cannot write to the call field, and it searches one operation, since the SDK reads the
  log per operation.
- `km4be-spot-maps`: the stations on the app's own spot board (POTA, SOTA, WWFF and the rest) on a world map that scrolls
  and zooms, with a dot to a station colored by band, and a button that puts the one you tapped in the log.
- `km4be-satellite-info`: the next amateur satellite passes for where the operator is, with a sky plot that
  can be scrubbed along for the Doppler shift, the frequencies and transponder kind of each satellite,
  AMSAT's reports, and a page to send a report to AMSAT.

All of them are published to the extension catalog at
[catalog.ham2k.net](https://catalog.ham2k.net). Their keys follow the
`<callsign>-<name>` convention, so a packed `.h2kext` also installs from a file
like any other extension; manage them under Features & Extensions. They need
Ham2K Logger 26.9.0 (170) or later; on older hosts the panels show an
unavailable message. The prototype's placements do not carry over, since a
placement is keyed by extension.

## Development

The three SVG panels need `@ham2k/extension-sdk` 0.5.0 or later, the first
release with `svgScene`, the render environment and the radio host APIs. It
installs from npm like any other dependency:

```sh
npm install
npm run typecheck --workspace @ham2k/ext-ki2d-radio-panel
npm run test --workspace @ham2k/ext-ki2d-radio-panel
npm run pack --workspace @ham2k/ext-ki2d-radio-panel
```

The same three scripts exist for `@ham2k/ext-ki2d-weather-panel` and
`@ham2k/ext-ki2d-solar-panel`.

To see a panel while working on it, preview it in a browser:

```sh
node scripts/preview-panels.mjs extensions/dashboard/ki2d-solar-panel
```

It serves every panel the extension registers at http://localhost:4417/, at
several pane sizes in light and dark, and rebuilds and re-renders on each
change to the source. Hovering a chart inspects it, and buttons send their
events to the panel. A `preview.json` beside the manifest adds cases (an
operation, a QSO, a placement's settings, a locale); the script's header
describes its fields. Network responses are cached for 15 minutes, radio
panels see a demo radio, and the browser lays out the text, so check spacing
on a device before calling it final. A new release goes to the catalog with
`h2kext-publish`, under a new version: a version's bundle is frozen once the
catalog approves it.
