# Score Arranger — Third-Party Notices

Score Arranger is built on the shoulders of many open-source projects.
This file lists every third-party component whose code is **bundled** into
the distributed app, its license, and any conditions attached to its
redistribution.

For the **complete machine-extracted dependency list** (39 npm packages +
~60 Python packages, transitive), see
[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).

For corresponding-source obligations under GPL-3.0, see
[`SOURCE.md`](SOURCE.md).

For privacy practices, see [`PRIVACY.md`](PRIVACY.md).

---

## 1. Core libraries (bundled, top-level)

### 1.1 npm (Electron renderer + main process)

| Component | License | Role |
|-----------|---------|------|
| [React](https://react.dev/) + [react-dom](https://react.dev/) | MIT | UI framework |
| [Zustand](https://github.com/pmndrs/zustand) | MIT | State management |
| [Electron](https://www.electronjs.org/) | MIT | Desktop runtime (devDependency, redistributed via electron-builder) |
| [OpenSheetMusicDisplay](https://github.com/opensheetmusicdisplay/opensheetmusicdisplay) | BSD-3-Clause | In-app score rendering (SVG) |
| [VexFlow](https://github.com/0xfe/vexflow) (via OSMD) | MIT | Music notation primitives |
| [Verovio](https://github.com/rism-digital/verovio) | **LGPL-3.0-or-later** | PDF export rendering (see §1.3) |
| [Tone.js](https://github.com/Tonejs/Tone.js) | MIT | Audio playback engine |
| [@tonejs/midi](https://github.com/Tonejs/Midi) | MIT | MIDI file parsing |
| [standardized-audio-context](https://github.com/chrisguttandin/standardized-audio-context) | MIT | Web Audio compatibility |
| [jsPDF](https://github.com/parallax/jsPDF) | MIT | PDF assembly |
| [JSZip](https://stuk.github.io/jszip/) | **MIT OR GPL-3.0-or-later** (dual) | MXL zip handling |
| [pako](https://github.com/nodeca/pako) | **MIT AND Zlib** | Compression (used by JSZip) |
| [fast-png](https://github.com/image-js/fast-png) | MIT | PNG encoding |
| [fflate](https://github.com/101arrowz/fflate) | MIT | Compression |
| [Vite](https://vitejs.dev/) | MIT | Build tooling (devDependency, output bundled) |
| [electron-updater](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater) | MIT | Auto-update check against GitHub Releases (0.1.36+) |
| [pitchy](https://github.com/ianprime0509/pitchy) | ISC | Real-time pitch detection (McLeod / YIN) for Mic Practice (0.1.35+) |
| [NSIS](https://nsis.sourceforge.io/) (Windows installer wrapper, 0.1.44+) | **zlib / libpng** | Bundled by `electron-builder` into `*-win-x64-setup.exe`. Source: https://sourceforge.net/projects/nsis/ |

### 1.2 Python (frozen via PyInstaller into `score-arranger-engine` binary)

| Component | License | Role |
|-----------|---------|------|
| [music21](https://github.com/cuthbertLab/music21) | BSD-3-Clause | MusicXML/MIDI parsing & writing, music theory analysis |
| [MCP SDK](https://github.com/modelcontextprotocol/python-sdk) (`mcp`) | MIT | Model Context Protocol server |
| [numpy](https://numpy.org/) (via music21) | BSD-3-Clause | Numerical arrays |
| [matplotlib](https://matplotlib.org/) (via music21) | matplotlib (PSF-based) | Plotting (rarely invoked by Score Arranger) |
| [requests](https://requests.readthedocs.io/) | Apache-2.0 | HTTP (MCP transport) |
| [pydantic](https://docs.pydantic.dev/) + pydantic-core | MIT | MCP schema validation |
| [jsonschema](https://github.com/python-jsonschema/jsonschema) | MIT | Schema validation |
| [Pillow (PIL)](https://python-pillow.org/) | MIT-CMU | Image handling (via matplotlib) |
| [chardet](https://github.com/chardet/chardet) | LGPL-2.1 | Character encoding detection |
| [PyInstaller](https://pyinstaller.org/) bootloader | Apache-2.0 (with exception) | Runtime loader |
| [cryptography](https://github.com/pyca/cryptography) | Apache-2.0 OR BSD-3-Clause | TLS for HTTP |
| [PyJWT](https://github.com/jpadilla/pyjwt) | MIT | (MCP optional auth) |
| [anyio](https://github.com/agronholm/anyio) | MIT | Async I/O |
| [httpx](https://github.com/encode/httpx) / httpcore / h11 | BSD-3-Clause | HTTP client |
| [starlette](https://www.starlette.io/) / uvicorn / sse-starlette | BSD-3-Clause | MCP SSE transport |
| [click](https://click.palletsprojects.com/) | BSD-3-Clause | CLI handling |

A full machine-extracted list of all transitive Python dependencies
(version + license) lives in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).

### 1.3 Verovio (LGPL-3.0-or-later) — special notice

Verovio is licensed under the GNU Lesser General Public License v3 (or later).
This means:

1. **Right to replace** — End users have the right to replace the Verovio
   component with a modified version. In Score Arranger, Verovio is loaded
   as a separate, dynamically-imported bundle. Replacement instructions are
   documented in [`SOURCE.md`](SOURCE.md#replacing-verovio).
2. **Source availability** — The source code for the exact Verovio version
   bundled (currently v6.1.0) is publicly available at
   <https://github.com/rism-digital/verovio>. We do not modify Verovio.
3. **No additional restrictions** — LGPL does not require us to display
   any attribution string on rendered output. We removed Verovio's default
   "MEI engraved with Verovio" footer for cleaner output; this notice file
   serves as the formal attribution instead.

---

## 2. Audio samples and PDF resources

### 2.1 Core samples — bundled in the app (since 0.1.119)

`scripts/fetch-bundled-samples.mjs` downloads the core samples at build time
into `build/samples/`, and `electron-builder` ships them under
`Contents/Resources/samples/` so playback needs no network. They are served
to the renderer through the `sa-samples://` scheme.

| Sample set | License | Attribution | License URL |
|------------|---------|-------------|-------------|
| Salamander Grand Piano (v3) | **CC-BY 3.0 Unported** | © Alexander Holm — <https://sfzinstruments.github.io/pianos/salamander> | <https://creativecommons.org/licenses/by/3.0/> |
| tonejs-instruments (violin, cello, flute, clarinet, nylon guitar, harp) | varies (see [repo](https://github.com/nbrosowsky/tonejs-instruments)) — most samples derive from VSCO 2 (CC0) and Salamander (CC-BY 3.0) | © Nicholas Brosowsky and individual sample authors | mixed (see per-sample README in repo) |
| Harpsichord (gleitz/midi-js-soundfonts, FluidR3-derived) | **To be verified** — the FluidR3 license text has not been checked against this repository | gleitz / FluidR3 authors | — |

The CC-BY 3.0 license for Salamander Grand Piano requires attribution
whenever the samples are used to produce derivative works. The on-screen
attribution in the About dialog satisfies this requirement.

### 2.2 Optional sample layers — runtime download, not bundled

The VSCO 2 articulation layers (violin / viola / cello sustain and
staccato) are fetched lazily online after first launch; they are not part of
the installer. VSCO 2 is released under CC0.

### 2.3 PDF.js resources — bundled (`samples/pdfjs/`)

Used by PDF import to decode pages (PDF.js is Apache-2.0). The resources carry
their own license files, which are shipped next to them:

| Resource | License file | License |
|----------|--------------|---------|
| `standard_fonts/` Liberation fonts | `LICENSE_LIBERATION` | SIL Open Font License 1.1 |
| `standard_fonts/` Foxit fonts | `LICENSE_FOXIT` | BSD-style (PDFium Authors) |
| `wasm/` OpenJPEG decoder | `LICENSE_OPENJPEG` | BSD 2-Clause |
| `wasm/` JBIG2 decoder | `LICENSE_JBIG2` | BSD-style (PDFium Authors) |
| `wasm/` qcms colour management | `LICENSE_QCMS` | MIT |
| `cmaps/` | — | Apache-2.0 (PDF.js) |

---

## 3. Musical works (bundled in `engine/core/sample_scores/`)

Score Arranger ships **212 sample scores** in the frozen engine binary
(under `core/sample_scores/`):

- **45** long-standing samples (music21 corpus passthrough, CCARH grey zone)
- **38** **OpenScore Lieder** `.mxl` (CC0; 0.1.40 / 0.1.43)
- **19** **music21 corpus exports** (0.1.42 / 0.1.43; covers Renaissance
  Ciconia / Palestrina, Modern Schoenberg / Webern, Bach 聖詠加碼,
  American Beach / Liliuokalani)
- **1** **Trecento** madrigal (0.1.43)
- **110** **Humdrum / KernScores exports** (0.1.44; Bach Two-Part Inventions
  BWV 772-786 全 15, Beethoven 32 鋼琴奏鳴曲 + 16 弦樂四重奏 mvt.1 全套,
  Mozart 鋼琴奏鳴曲, Chopin Op.28 Preludes + Mazurkas, Haydn + Joplin)
The musical works themselves are all in the **public domain** (composers
from Bach to Verdi, all died ≥ 70 years ago). The MusicXML **encodings**
carry varying provenance:

**OpenScore Lieder (13 files)** — sourced from
<https://github.com/OpenScore/Lieder>, released under
[**CC0 1.0 Universal**](https://creativecommons.org/publicdomain/zero/1.0/)
("No Rights Reserved"). Commercial redistribution unrestricted. Files
prefixed `openscore_*.mxl` are these — Beethoven Op.48/52 Lieder,
Schubert Schöne Müllerin selections, Schumann Dichterliebe / Liederkreis /
Frauenliebe selections, Brahms Op.43.

**Humdrum / KernScores files (110, added 0.1.44, files without prefix —
`bach_invention_*.musicxml`, `beethoven_sonata_*.musicxml`, etc.)** — sourced
from <https://github.com/humdrum-tools/inventions> and
<https://github.com/craigsapp/{beethoven-piano-sonatas,beethoven-string-quartets,mozart-piano-sonatas,chopin-preludes,chopin-mazurkas,haydn-piano-sonatas,joplin}>.
These are Stanford CCARH / David Huron / Craig Sapp encodings of public-domain
compositions, distributed by the Humdrum Project. The encoding license is the
same grey-zone as music21 corpus (see below): freely redistributable for
non-commercial use; commercial users should verify with the original encoder.

**Online corpus library (`corpus-v1` release assets, downloaded on demand —
NOT shipped in the binary)** — Score Arranger also offers a larger optional
library fetched at runtime (~1103 movements as of 0.1.105). The musical works are
all **public domain**; the MusicXML encodings derive from these open archives:

- **Humdrum / KernScores** (Craig Sapp / Stanford CCARH) —
  <https://github.com/craigsapp/{bach-370-chorales,art-of-the-fugue,bach-musical-offering,vivaldi-op6,scriabin,beethoven-piano-sonatas,beethoven-string-quartets,mozart-piano-sonatas,haydn-piano-sonatas,hummel-preludes,scarlatti-keyboard-sonatas,chopin-mazurkas,joplin}>.
  Same grey-zone encoding terms as the bundled Humdrum files above.
- **Josquin Research Project** (Stanford, Jesse Rodin et al.) —
  <https://github.com/josquin-research-project> (`Jos`, `Ock`, `Obr`, `Bus`,
  `Duf`, `Rue`, `Isa`): Renaissance Masses & motets by Josquin, Ockeghem,
  Obrecht, Busnoys, Du Fay, Pierre de la Rue, Isaac. Released by the JRP for
  open scholarly/non-commercial use; works are public domain.
- **music21 corpus** string-quartet movements (Beethoven / Mozart / Haydn) plus
  Handel's *Lascia ch'io pianga* (from *Rinaldo*, HWV 7) — same music21 corpus
  terms as below.
- **Mutopia Project** (<https://www.mutopiaproject.org>) — Handel violin
  sonatas, derived from MIDI exports of the project's LilyPond editions.
  Unlike the public-domain–encoding archives above, Mutopia's *typesetting*
  is licensed **[CC-BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/)**,
  which requires **attribution + share-alike**. Attribution per work
  (`cloud_handel_hwv*.musicxml`):
  - *Violin Sonata in A major, HWV 361* (Op. 1 No. 3) — typeset by **Felix Hammer**.
  - *Violin Sonata in F major, HWV 370* (Op. 1 No. 12) — typeset by **Felix Hammer**.

  These encodings are redistributed under the same CC-BY-SA 2.5 terms;
  derivatives must keep the attribution and share-alike obligation.

Commercial redistribution of these encodings should be verified with the
original encoders; the app fetches them for end-user study, not resale.

**Most files** (~41 of 45 long-standing + 110 humdrum) have no `<rights>` tag
and were obtained from publicly available encoding archives. They are treated
as
[music21 corpus](https://github.com/cuthbertLab/music21/blob/master/music21/corpus/license.txt) –
type redistributions, which the music21 license describes as:

> ...distributed with the permission of the encoders (and, where needed,
> the composers or arrangers) and where permitted under United States
> copyright law. Some encodings included in the corpus may not be used
> for commercial uses or have other restrictions.

**Files with explicit notices** (treat with extra care for commercial use):

| File | `<rights>` text | Notes |
|------|-----------------|-------|
| `bach_bwv281.musicxml` | Copyright 1994, Center for Computer Assisted Research in the Humanities | CCARH/MuseData encoding, freely redistributable for non-commercial use per [MuseData policy](http://www.musedata.org/) |
| `corelli_opus3no1_1grave.musicxml` | © 2014, Creative Commons License (CC-BY) | Per CC-BY: attribute encoder, give license URL |
| `schubert_Lindenbaum.musicxml` | Copyright © | Encoder unidentified; included on best-effort basis. Commercial redistributors should re-encode from public-domain score. |
| `schumann_clara_opus17_movement3.musicxml` | © | Encoder unidentified; same caveat as above. |

If you plan to **commercially distribute** arrangements derived from these
sample scores, you should either (a) substitute your own MusicXML encoding
of the public-domain work, or (b) verify the specific encoding's license
with the original encoder.

### 3.1 Standalone MIDI library (`data/classical-midi-20261023/`, not bundled)

40 MIDI files from the Mutopia Project, kept in the repository as an
isolated data set. **It is not covered by this project's GPL-3.0 license and
is not shipped in the installer or loaded by the app's repertoire dialog.**
Per-file attribution and license URLs are in
`data/classical-midi-20261023/ATTRIBUTION.md` and `manifest.json`.

| License | Files |
|---------|-------|
| CC BY-SA 3.0 | 32 |
| Public Domain | 7 |
| CC BY 4.0 | 1 |

CC BY-SA 3.0 is **not** one of the licenses CC designates as one-way
compatible with GPL-3.0 (only BY-SA 4.0 is). Verbatim redistribution needs
attribution and the license link; adaptations (importing and arranging the
files, then redistributing the result) must stay under BY-SA. Before bundling
any of these files, either use only the 7 Public Domain files and the CC BY
4.0 file, or comply with the BY-SA terms per file. The manifest's
`product_redistribution` flag is a working note, not a legal conclusion.

---

## 4. AI integration

Score Arranger's "AI suggestions" feature optionally uses Anthropic's
Claude API (or any OpenAI-compatible / Ollama endpoint the user configures).

- **API key**: User-provided in the in-app settings dialog or via
  environment variable. The key is never bundled, transmitted to us,
  or stored on any server.
- **Data flow**: When a user clicks "🤖 AI 建議" inside the Measure
  Editor or natural-language panel, the relevant score segment (notes,
  dynamics of the targeted region) is sent directly from the user's
  computer to the user-configured LLM endpoint. No other data is sent.
- **Terms of service**: Use of Claude API is subject to Anthropic's
  [Usage Policies](https://www.anthropic.com/legal/aup) and
  [Commercial Terms](https://www.anthropic.com/legal/commercial-terms).
  Other providers' terms apply to their respective APIs.
- **Disabling**: If no API key is configured, the AI features explain
  how to enable them but make no network calls.

For broader privacy practices, see [`PRIVACY.md`](PRIVACY.md).

---

## 4b. Website hosting & analytics (landing page only, 0.1.45+)

The marketing site <https://score-arranger.vercel.app/> is hosted on
**Vercel** (free tier; static deploy from the `website/` folder of this
repo). The desktop application **does not** depend on Vercel.

The landing page loads
[**Cloudflare Web Analytics**](https://www.cloudflare.com/web-analytics/)
to count aggregate page views and referrers. Per Cloudflare's stated
practice this collects **no cookies, no fingerprints, no PII**, and the
data is not linked to any user account. See [`PRIVACY.md`](PRIVACY.md)
§3.7 for the full disclosure.

Neither service is part of Score Arranger itself — they are infrastructure
for the marketing site only.

---

## 5. Trademarks

- **MuseScore** is a trademark of MuseScore BVBA
- **Dorico** is a trademark of Steinberg Media Technologies GmbH
- **Sibelius** is a trademark of Avid Technology, Inc.
- **Claude** and **Anthropic** are trademarks of Anthropic, PBC
- **MX Master** is a trademark of Logitech International S.A.
- **macOS** is a trademark of Apple Inc.

These names appear in Score Arranger's UI and documentation in a strictly
**nominative fair use** capacity (to identify the products being interoperated
with). No endorsement is implied.

---

## 6. Score Arranger itself

- **License**: [GPL-3.0-only](LICENSE) (SPDX: `GPL-3.0-only`)
- **Copyright**: © 2026 Kevin Lin
- **Source**: <https://github.com/kevinlinxyz/score-arranger>
  (replace with actual URL once public)
- **Corresponding Source for binaries**: see [`SOURCE.md`](SOURCE.md)

To contribute, see [`CONTRIBUTING.md`](CONTRIBUTING.md).
To report security issues, see [`SECURITY.md`](SECURITY.md).

---

*This notice is maintained alongside the codebase. The npm/Python lists in
§1 may lag transitive updates; the canonical machine-extracted list lives
in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md), which is regenerated
per release.*
