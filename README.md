# Fret & Breath

A small LOKI notebook for guitar and ocarina riffs. Add a song, split it into
parts such as "Ocarina version", "String version" or "Full", and keep named
guitar and ocarina pieces in each part. Each signed-in LOKI account has its own
songs. The browser code and fonts are served by the app itself.

- **Song**: a name and up to 12 parts.
- **Part**: a name and up to 24 pieces.
- **Piece**: a name, an instrument (guitar or ocarina), a tuning, and the
  notation.

Click **Edit song** to rename, add, remove or reorder the song's parts and
pieces. Click **Edit** on a piece to go straight to its notation. Changes are
saved together when you click **Save song**.

## Build and install

Use LOKI 0.7.0 and its `cargo-loki` packaging tool. Run these commands from this
repository.

```text
rustup target add wasm32-wasip2
cargo update -p loki-sdk --precise 0.7.0
cargo loki package --locked
```

Import `target/loki/fret-and-breath-0.2.0.loki-app` from **Applications**, grant
access to the people or groups that should use it, and enable it. The package
asks for LOKI's SQLite capability to store each user's songs.

Version 0.2.0 replaces the 0.1.0 practice player. On upgrade it deletes the old
0.1.0 arrangements and starts with no songs.

## Guitar

Write ASCII tab with six lines per staff, highest string first. **Insert blank
staff** adds an empty staff for the piece's tuning. Presets include Standard,
Drop D, Open D and DADGAD. For custom tuning, enter six open-string pitches
from lowest to highest. The editor warns about incomplete staves and frets
above 24. `x` marks a muted string.

```text
e|--------0-------|
B|------1---1-----|
G|----0-------0---|
D|--2-----------2-|
A|3---------------|
E|----------------|
```

## Ocarina

Enter pitches separated by spaces. `|` starts a measure. `R` or `-` is a rest.
Add a suffix like `:2` for a two-beat note. A pitch without an octave uses the
tonic's octave. The note palette inserts pitches that fit the selected
instrument.

```text
C5 D5 E5 G5 | A5:2 G5 E5 | D5 E5 G5 D5 | C5:3 R
```

Each note gets a small fingering chart. The top row shows the eight finger
holes, the middle row the two subholes, and the bottom row the thumbs. The
charts are for single-chamber 12-hole transverse ocarinas with Asian high-note
fingerings. Alto C defaults to sounding `C5`. Use the tonic setting for other
keys and sizes. Check accidentals and subhole positions against your maker's
chart.
[STL fingering charts](https://www.stlocarina.com/pages/convention-booklets-and-instructions) · [Pure Ocarinas fingering systems](https://www.pureocarinas.com/ocarina-fingering-system)

## Check

```text
node --test tests/notation.test.mjs
cargo test --locked
cargo check --locked --target wasm32-wasip2
```
