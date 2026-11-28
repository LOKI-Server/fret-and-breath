import { STANDARD, GUITAR_TUNINGS, OCARINA_KEYS, FINGERS, pitch, noteName, blankTab, guitarMap, ocarinaMap } from "./notation.mjs";

const $ = selector => document.querySelector(selector);
const workspace = $("#workspace");
const csrf = $('meta[name="csrf-token"]').content;
const instruments = { guitar: "Guitar", ocarina: "Ocarina" };
const MAX_PARTS = 12, MAX_PIECES = 24;
const HOLES = ["LP", "LR", "LM", "LI", "RI", "RM", "RR", "RP"];
const state = { songs: [], song: null, part: 0, draft: null, dirty: false, query: "", request: 0, busy: false };
const safe = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

async function api(path, method = "GET", data) {
  const request = { method, headers: { "x-csrf-token": csrf, accept: "application/json" }, redirect: "manual", cache: "no-store" };
  if (data !== undefined) {
    request.headers["content-type"] = "application/json";
    request.body = JSON.stringify(data);
  }
  const response = await fetch(path, request);
  if (response.type === "opaqueredirect" || response.status === 401) throw new Error("Your LOKI session expired. Refresh to sign in again.");
  if (!response.ok) {
    const message = await (response.headers.get("content-type")?.includes("application/json")
      ? response.json().then(body => body.error) : response.text());
    throw new Error(message || "The request could not be completed.");
  }
  return response.status === 204 ? null : response.json();
}

let notification;
function notice(message, error = false) {
  const output = $("#notice");
  clearTimeout(notification);
  output.textContent = message;
  output.classList.toggle("error", error);
  output.hidden = false;
  notification = setTimeout(() => { output.hidden = true; }, error ? 8000 : 3500);
}

function confirmAction(title, message, label) {
  const dialog = $("#confirm-dialog");
  $("#confirm-title").textContent = title;
  $("#confirm-message").textContent = message;
  $("#confirm-action").textContent = label;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true }));
}

function canLeave() {
  return !state.dirty || confirmAction("Discard unsaved changes?", "Your edits to this song will be lost.", "Discard changes");
}

function renderLibrary() {
  const phrase = state.query.trim().toLowerCase();
  const matches = state.songs.filter(song => song.name.toLowerCase().includes(phrase));
  $("#library-count").textContent = plural(state.songs.length, "song");
  $("#library-list").innerHTML = matches.length ? matches.map(song => `<button type="button" class="library-entry" data-id="${safe(song.id)}"
    aria-current="${state.song?.id === song.id}"><span class="song-icon" aria-hidden="true">♪</span><span><strong>${safe(song.name)}</strong>
    <small>${plural(song.part_count, "part")} · ${plural(song.piece_count, "piece")}</small></span></button>`).join("")
    : `<p class="library-empty">${state.songs.length ? "No songs match." : "No songs yet."}</p>`;
}

function show(song, focus = true) {
  state.request++;
  state.song = song;
  state.draft = null;
  state.dirty = false;
  state.part = Math.min(state.part, Math.max(0, (song?.parts.length ?? 1) - 1));
  renderLibrary();
  if (song) renderSong();
  else renderEmpty();
  if (focus) workspace.focus();
}

async function openSaved(id) {
  if (state.busy || !await canLeave()) return;
  const request = ++state.request;
  try {
    const song = await api(`/api/songs/${encodeURIComponent(id)}`);
    if (state.request !== request) return;
    state.part = 0;
    show(song);
  } catch (error) { notice(error.message, true); }
}

function tuningLabel(piece) {
  if (piece.instrument === "guitar") return GUITAR_TUNINGS[piece.tuning] ?? piece.tuning;
  return `12-hole ${OCARINA_KEYS[piece.tuning] ?? piece.tuning}`;
}

function mapFor(piece) {
  return piece.instrument === "guitar" ? guitarMap(piece.notation, piece.tuning) : ocarinaMap(piece.notation, piece.tuning);
}

function warnings(map) {
  return map.warnings.length ? `<div class="warnings"><ul>${map.warnings.map(message => `<li>${safe(message)}</li>`).join("")}</ul></div>` : "";
}

function renderEmpty() {
  workspace.innerHTML = `<header class="hero"><div><h1>Your riff notebook</h1>
    <p class="hero-info">Add a song, split it into parts like “Ocarina version”, “Strings” or “Full”, and keep guitar tab and ocarina notes in each.</p></div>
    <div class="row wrap"><button type="button" class="accent" data-action="new">New song</button></div></header>`;
}

function renderSong() {
  const song = state.song;
  const part = song.parts[state.part];
  const pieces = song.parts.reduce((count, entry) => count + entry.pieces.length, 0);
  workspace.innerHTML = `<header class="hero"><div><h1>${safe(song.name)}</h1>
    <p class="hero-info">${plural(song.parts.length, "part")} · ${plural(pieces, "piece")}</p></div>
    <div class="row wrap"><button type="button" class="accent" data-action="edit">Edit song</button></div></header>
    ${part ? `<div class="part-tabs" role="group" aria-label="Parts">${song.parts.map((entry, index) => `<button type="button" data-part-tab="${index}"
      aria-pressed="${index === state.part}">${safe(entry.name)} <small>${entry.pieces.length}</small></button>`).join("")}</div>
    <div class="piece-list">${part.pieces.length ? part.pieces.map(pieceCard).join("")
      : '<div class="empty-map">No pieces in this part yet. <button type="button" class="small" data-action="add-here">Add a piece</button></div>'}</div>`
    : '<div class="empty-map">This song has no parts yet. <button type="button" class="small" data-action="edit">Add a part</button></div>'}`;
}

function pieceCard(piece, index) {
  return `<section class="card piece"><div class="piece-heading"><div><h2>${safe(piece.name)}</h2>
    <div class="row wrap piece-meta"><span class="pill ${piece.instrument}">${instruments[piece.instrument]}</span><span class="subtle">${safe(tuningLabel(piece))}</span></div></div>
    <button type="button" class="small" data-edit-piece="${index}" aria-label="Edit ${safe(piece.name)}">Edit</button></div>
    ${piece.instrument === "guitar" ? `<pre class="source">${safe(piece.notation || "No tab yet.")}</pre>` : fingerings(piece)}</section>`;
}

function fingerings(piece) {
  const map = ocarinaMap(piece.notation, piece.tuning);
  if (!map.events.length) return map.warnings.length ? warnings(map) : '<p class="subtle">No notes yet.</p>';
  const chips = map.events.map((event, index) => {
    const bar = index && event.measure !== map.events[index - 1].measure ? '<span class="barline" aria-hidden="true"></span>' : "";
    const length = event.beats > 1 ? `<small>${event.beats} beats</small>` : "";
    if (event.rest) return `${bar}<span class="fingering rest"><b>Rest</b>${length}</span>`;
    const note = noteName(event.midi);
    if (!event.covered) return `${bar}<span class="fingering out"><b>${note}</b><small>out of range</small></span>`;
    const hole = name => `<i class="${event.covered.includes(name) ? "covered" : ""}"></i>`;
    const cover = event.covered.length ? `cover ${event.covered.map(name => FINGERS[name]).join(", ")}` : "all holes open";
    return `${bar}<span class="fingering" role="img" aria-label="${note}${event.beats > 1 ? `, ${event.beats} beats` : ""}: ${cover}"><b>${note}</b>${length}
      <span class="holes">${HOLES.map(hole).join("")}</span><span class="holes pair">${hole("LS")}${hole("RS")}</span><span class="holes pair">${hole("LT")}${hole("RT")}</span></span>`;
  }).join("");
  return `<div class="fingerings">${chips}</div>${warnings(map)}
    <div class="legend"><span><i class="dot covered" aria-hidden="true"></i> Covered</span><span><i class="dot" aria-hidden="true"></i> Open</span><span>Top row: finger holes · middle: subholes · bottom: thumbs</span></div>`;
}

function blankPiece(instrument) {
  return { name: instrument === "guitar" ? "Guitar riff" : "Ocarina melody", instrument, tuning: instrument === "guitar" ? STANDARD : "C5", notation: "" };
}

function edit(song = null, focus = '[name="name"]') {
  state.request++;
  state.draft = song ? structuredClone(song) : { name: "", parts: [{ name: "Main", pieces: [] }] };
  state.dirty = false;
  renderEditor();
  $(focus)?.focus();
}

const options = (values, active) => Object.entries(values).map(([value, label]) => `<option value="${safe(value)}"${value === active ? " selected" : ""}>${safe(label)}</option>`).join("");
const pieceSelector = (part, piece) => `[data-part="${part}"] [data-piece="${piece}"]`;

function moveButtons(kind, index, count, label) {
  return `<button class="small" type="button" data-action="${kind}-up" aria-label="Move ${label} up" ${index === 0 ? "disabled" : ""}>↑</button>
    <button class="small" type="button" data-action="${kind}-down" aria-label="Move ${label} down" ${index === count - 1 ? "disabled" : ""}>↓</button>`;
}

function renderEditor() {
  const song = state.draft;
  workspace.innerHTML = `<form id="editor" class="editor"><header class="hero"><div><h1>${song.id ? "Edit song" : "New song"}</h1></div>
    <div class="row wrap"><button type="button" data-action="cancel">Cancel</button><button class="accent" type="submit">Save song</button></div></header>
    <section class="card"><label class="field">Song name<input name="name" required maxlength="100" value="${safe(song.name)}"></label></section>
    ${song.parts.map((part, index) => partEditor(part, index, song.parts.length)).join("")}
    <div><button type="button" data-action="add-part" ${song.parts.length >= MAX_PARTS ? "disabled" : ""}>+ Add part</button></div>
    <p class="form-error" id="form-error" role="alert" hidden></p><div class="editor-foot">${song.id ? '<button type="button" class="danger" data-action="delete">Delete song</button>' : "<span></span>"}<button type="submit" class="accent">Save song</button></div></form>`;
  for (const element of workspace.querySelectorAll("[data-piece]")) feedback(element);
}

function partEditor(part, index, count) {
  return `<section class="card part-editor" data-part="${index}" aria-label="Part ${index + 1}">
    <div class="row wrap"><label class="field grow">Part ${index + 1}<input data-field="part-name" required maxlength="60" placeholder="Ocarina version" value="${safe(part.name)}"></label>
      ${moveButtons("part", index, count, `part ${index + 1}`)}<button class="small danger" type="button" data-action="remove-part">Remove part</button></div>
    ${part.pieces.map((piece, position) => pieceEditor(piece, index, position, part.pieces.length)).join("")}
    <div class="row wrap">${Object.entries(instruments).map(([instrument, label]) => `<button type="button" class="small" data-action="add-piece" data-instrument="${instrument}"
      ${part.pieces.length >= MAX_PIECES ? "disabled" : ""}>+ ${label} piece</button>`).join("")}</div></section>`;
}

function pieceEditor(piece, part, index, count) {
  const guitar = piece.instrument === "guitar";
  const tunings = guitar ? GUITAR_TUNINGS : OCARINA_KEYS;
  const picked = Object.hasOwn(tunings, piece.tuning) ? piece.tuning : "custom";
  const help = `help-${part}-${index}`;
  return `<div class="piece-editor ${piece.instrument}" data-piece="${index}">
    <div class="field-grid">
      <label class="span-two">Piece name<input data-field="name" required maxlength="60" value="${safe(piece.name)}"></label>
      <label>Instrument<select data-field="instrument">${options(instruments, piece.instrument)}</select></label>
      <label>${guitar ? "Tuning" : "12-hole ocarina"}<select data-field="preset">${options({ ...tunings, custom: "Custom" }, picked)}</select></label>
      <label>${guitar ? "Open strings, low to high" : "Sounding tonic"}<input data-field="tuning" required maxlength="40" value="${safe(piece.tuning)}"></label>
    </div>
    <label class="field">${guitar ? "Tab" : "Notes"}<textarea class="notation-input" data-field="notation" maxlength="8192" spellcheck="false" aria-describedby="${help}">${safe(piece.notation)}</textarea></label>
    <p class="subtle" id="${help}">${guitar ? "Six lines per staff, highest string first. Line up notes that sound together. Use x for a mute." : "Notes like C5 D5 E5:2. R is a rest, | starts a measure, and a note without an octave uses the tonic’s octave."}</p>
    ${guitar ? '<div><button type="button" class="small" data-action="insert-staff">Insert blank staff</button></div>' : `<div class="palette" aria-label="Insert a note">${notePalette(piece.tuning)}</div>`}
    <div data-feedback></div>
    <div class="row wrap end">${moveButtons("piece", index, count, piece.name || `piece ${index + 1}`)}<button class="small danger" type="button" data-action="remove-piece">Remove piece</button></div></div>`;
}

function notePalette(tuning) {
  const tonic = pitch(tuning);
  const naturalSteps = [-3, -1, 0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17];
  const choices = tonic === null ? [] : naturalSteps.map(offset => noteName(tonic + offset));
  return [...choices, "R", "|"].map(note => `<button type="button" data-token="${note}">${note}</button>`).join("");
}

function located(element) {
  const partElement = element.closest("[data-part]"), pieceElement = element.closest("[data-piece]");
  const part = partElement ? state.draft.parts[Number(partElement.dataset.part)] : undefined;
  return { part, partIndex: Number(partElement?.dataset.part), piece: pieceElement ? part.pieces[Number(pieceElement.dataset.piece)] : undefined,
    pieceIndex: Number(pieceElement?.dataset.piece), pieceElement };
}

function feedback(element) {
  const { piece } = located(element);
  const map = mapFor(piece);
  element.querySelector("[data-feedback]").innerHTML = (map.events.length ? `<p class="subtle">${plural(map.events.length, "note")} read</p>` : "") + warnings(map);
}

function editorInput(event) {
  if (!state.draft) return;
  const { name, value, dataset } = event.target;
  const { part, piece, pieceElement } = located(event.target);
  if (name === "name") state.draft.name = value;
  else if (dataset.field === "part-name" && !piece) part.name = value;
  else if (piece && ["name", "tuning", "notation"].includes(dataset.field)) {
    piece[dataset.field] = value;
    if (dataset.field === "tuning") {
      const tunings = piece.instrument === "guitar" ? GUITAR_TUNINGS : OCARINA_KEYS;
      pieceElement.querySelector('[data-field="preset"]').value = Object.hasOwn(tunings, value) ? value : "custom";
      const palette = pieceElement.querySelector(".palette");
      if (palette) palette.innerHTML = notePalette(value);
    }
    if (dataset.field !== "name") feedback(pieceElement);
  } else return;
  state.dirty = true;
}

function editorChange(event) {
  if (!state.draft) return;
  const { value, dataset } = event.target;
  const { piece, partIndex, pieceIndex, pieceElement } = located(event.target);
  if (!piece) return;
  if (dataset.field === "instrument") {
    piece.instrument = value;
    piece.tuning = value === "guitar" ? STANDARD : "C5";
    state.dirty = true;
    renderEditor();
    $(`${pieceSelector(partIndex, pieceIndex)} [data-field="instrument"]`).focus();
  } else if (dataset.field === "preset") {
    const tuning = pieceElement.querySelector('[data-field="tuning"]');
    if (value === "custom") return tuning.focus();
    tuning.value = value;
    editorInput({ target: tuning });
  }
}

function insertText(pieceElement, token, newline = false) {
  const area = pieceElement.querySelector('[data-field="notation"]');
  const before = area.value.slice(0, area.selectionStart), after = area.value.slice(area.selectionEnd);
  const padding = newline ? "\n" : " ";
  const inserted = (before && !/\s$/.test(before) ? padding : "") + token + (after && !/^\s/.test(after) ? padding : "");
  if (before.length + inserted.length + after.length > area.maxLength) return notice("This piece is full. Add another piece to continue.", true);
  area.setRangeText(inserted, area.selectionStart, area.selectionEnd, "end");
  editorInput({ target: area });
  area.focus();
}

function songData({ name, parts, revision }) {
  const pitchText = value => value.trim().replaceAll("♯", "#").replaceAll("♭", "b");
  return { name, revision, parts: parts.map(part => ({ name: part.name, pieces: part.pieces.map(piece => ({
    name: piece.name, instrument: piece.instrument, tuning: pitchText(piece.tuning), notation: piece.notation })) })) };
}

function remember(song) {
  const { parts, ...metadata } = song;
  state.songs = [metadata, ...state.songs.filter(entry => entry.id !== song.id)];
}

async function saveEdit(form) {
  if (state.busy || !state.draft) return;
  state.busy = true;
  const song = state.draft;
  form.inert = true;
  try {
    const saved = song.id ? await api(`/api/songs/${encodeURIComponent(song.id)}`, "PUT", songData(song))
      : await api("/api/songs", "POST", songData(song));
    remember(saved);
    show(saved);
    notice("Song saved.");
  } catch (error) {
    const output = $("#form-error");
    output.textContent = error.message;
    output.hidden = false;
    form.inert = false;
    output.scrollIntoView({ block: "nearest" });
  } finally { state.busy = false; }
}

async function removeSong() {
  const song = state.draft;
  if (state.busy || !await confirmAction("Delete song?", `“${song.name}” and all its parts and pieces will be deleted.`, "Delete song")) return;
  state.busy = true;
  try {
    await api(`/api/songs/${encodeURIComponent(song.id)}`, "DELETE", { revision: song.revision });
    state.songs = state.songs.filter(entry => entry.id !== song.id);
    show(null);
    notice("Song deleted.");
  } catch (error) { notice(error.message, true); }
  finally { state.busy = false; }
}

function swap(list, index, step) {
  const destination = index + step;
  if (destination < 0 || destination >= list.length) return null;
  [list[index], list[destination]] = [list[destination], list[index]];
  return destination;
}

async function editorClick(button) {
  const { action, token, instrument } = button.dataset;
  const { part, partIndex, piece, pieceIndex, pieceElement } = located(button);
  const draft = state.draft, parts = draft.parts;
  const confirmed = async (...args) => await confirmAction(...args) && state.draft === draft;
  const changed = focus => {
    state.dirty = true;
    renderEditor();
    const field = focus && $(focus);
    field?.focus();
    if (action.startsWith("add-")) field?.select?.();
  };
  if (token !== undefined) insertText(pieceElement, token);
  else if (action === "insert-staff") insertText(pieceElement, blankTab(piece.tuning), true);
  else if (action === "cancel") { if (await canLeave()) show(state.song); }
  else if (action === "delete") await removeSong();
  else if (action === "add-part" && parts.length < MAX_PARTS) {
    parts.push({ name: `Part ${parts.length + 1}`, pieces: [] });
    changed(`[data-part="${parts.length - 1}"] [data-field="part-name"]`);
  } else if (action === "remove-part") {
    if (part.pieces.length && !await confirmed("Remove part?", `“${part.name}” and its ${plural(part.pieces.length, "piece")} will be removed when you save.`, "Remove part")) return;
    parts.splice(partIndex, 1);
    changed('[data-action="add-part"]');
  } else if (action === "part-up" || action === "part-down") {
    const destination = swap(parts, partIndex, action === "part-up" ? -1 : 1);
    if (destination !== null) changed(`[data-part="${destination}"] [data-field="part-name"]`);
  } else if (action === "add-piece" && part.pieces.length < MAX_PIECES) {
    part.pieces.push(blankPiece(instrument));
    changed(`${pieceSelector(partIndex, part.pieces.length - 1)} [data-field="name"]`);
  } else if (action === "remove-piece") {
    if (piece.notation.trim() && !await confirmed("Remove piece?", `“${piece.name}” will be removed when you save.`, "Remove piece")) return;
    part.pieces.splice(pieceIndex, 1);
    changed(`[data-part="${partIndex}"] [data-action="add-piece"]`);
  } else if (action === "piece-up" || action === "piece-down") {
    const destination = swap(part.pieces, pieceIndex, action === "piece-up" ? -1 : 1);
    if (destination !== null) changed(`${pieceSelector(partIndex, destination)} [data-field="name"]`);
  }
}

async function handleWorkspace(event) {
  const button = event.target.closest("button");
  if (!button || state.busy) return;
  if (state.draft) return editorClick(button);
  const { action, partTab, editPiece } = button.dataset;
  if (partTab !== undefined) {
    state.part = Number(partTab);
    renderSong();
    $(`[data-part-tab="${partTab}"]`).focus();
  }
  if (action === "new") edit();
  if (action === "edit") edit(state.song);
  if (action === "add-here") edit(state.song, `[data-part="${state.part}"] [data-action="add-piece"]`);
  if (editPiece !== undefined) edit(state.song, `${pieceSelector(state.part, editPiece)} [data-field="notation"]`);
}

workspace.addEventListener("click", handleWorkspace);
workspace.addEventListener("input", editorInput);
workspace.addEventListener("change", editorChange);
workspace.addEventListener("submit", event => { event.preventDefault(); saveEdit(event.target); });
$("#library-list").addEventListener("click", event => {
  const button = event.target.closest("[data-id]");
  if (button) openSaved(button.dataset.id);
});
$("#search").addEventListener("input", event => { state.query = event.target.value; renderLibrary(); });
$("#new").addEventListener("click", async () => {
  if (state.busy || !await canLeave()) return;
  state.part = 0;
  edit();
});
$("#logout").addEventListener("click", async () => {
  if (state.busy || !await canLeave()) return;
  try {
    const result = await fetch("/logout", { method: "POST", headers: { "x-csrf-token": csrf }, redirect: "manual" });
    if (result.type !== "opaqueredirect" && !result.ok) throw new Error("Could not sign out.");
    state.dirty = false; location.replace("/_loki/signed-out");
  } catch (error) { notice(error.message, true); }
});
window.addEventListener("beforeunload", event => { if (state.dirty) { event.preventDefault(); event.returnValue = ""; } });

try {
  state.songs = await api("/api/songs");
  renderLibrary();
  const song = state.songs.length ? await api(`/api/songs/${encodeURIComponent(state.songs[0].id)}`) : null;
  if (state.request === 0) show(song, false);
} catch (error) {
  if (state.request === 0) show(null, false);
  notice(error.message, true);
}
