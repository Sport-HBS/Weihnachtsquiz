// Fragen-Editor (nur auf dem Smartboard / Lehrkraft-Rechner)
'use strict';
let ED = null, edCat = 0;
const EMOJIS = ['🎅', '🎬', '🎵', '🌍', '🏃', '🎄', '🧠', '⛷️', '🍪', '🎁', '❄️', '⭐', '🦌', '⚽', '🏀', '🤾', '📚', '🔔'];

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type || 'application/octet-stream' }));
  a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function importJson(cb) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = async () => {
    try {
      const q = JSON.parse(await inp.files[0].text());
      if (!q.categories || !Array.isArray(q.categories)) throw new Error('Keine gültige Fragen-Datei.');
      cb(q);
    } catch (e) { toast('Datei konnte nicht gelesen werden: ' + e.message, 'err'); }
  };
  inp.click();
}

function openEditor() {
  try { ED = JSON.parse(localStorage.getItem(QSTORE)); } catch { }
  if (!ED) return toast('Keine Fragen geladen.', 'err');
  edCat = Math.min(edCat, ED.categories.length - 1);
  let box = $('#editor');
  if (!box) { box = document.createElement('div'); box.id = 'editor'; document.body.appendChild(box); }
  box.hidden = false; $('#drawer').classList.remove('open');
  renderEditor();
}
function closeEditor() { $('#editor').hidden = true; ED = null; }

function renderEditor() {
  const c = ED.categories[edCat];
  $('#editor').innerHTML = `
  <div class="ed-top">
    <h2>📚 Fragen bearbeiten</h2><span class="sp"></span>
    <button class="btn small ghost" onclick="edExportJson()">⬇ Sicherung (.json)</button>
    <button class="btn small ghost" onclick="importJson(q=>{ED=q;edCat=0;renderEditor();toast('Datei geladen – noch speichern!')})">⬆ Datei laden</button>
    <button class="btn small ghost" onclick="edExportEnc()">🔐 Upload-Datei erzeugen</button>
    <button class="btn small ghost" onclick="closeEditor()">Abbrechen</button>
    <button class="btn green" onclick="edSave()">💾 Speichern</button>
  </div>
  <div class="ed-body">
    <div class="ed-cats">
      ${ED.categories.map((k, i) => `<button class="ed-cat ${i === edCat ? 'on' : ''}" onclick="edCat=${i};renderEditor()">${esc(k.icon || '❓')} ${esc(k.name)} <span class="muted">(${k.questions.length})</span></button>`).join('')}
      <button class="btn small gold" style="margin-top:.6rem" onclick="edAddCat()">+ Kategorie</button>
      <p class="muted" style="font-size:.85rem;margin-top:1rem">Änderungen gelten erst nach „Speichern“. Sie werden auf diesem Gerät gespeichert. Mit „Upload-Datei erzeugen“ kannst du sie dauerhaft online ablegen (siehe Anleitung).</p>
    </div>
    <div class="ed-main">${c ? `
      <div class="row ed-cathead">
        <select onchange="ED.categories[${edCat}].icon=this.value;renderEditor()" style="font-size:1.3rem">${[...new Set([c.icon, ...EMOJIS])].map(e => `<option ${e === c.icon ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select>
        <input type="text" value="${esc(c.name)}" oninput="ED.categories[${edCat}].name=this.value" style="flex:1;font-size:1.2rem;font-weight:700" placeholder="Name der Kategorie">
        <button class="btn small ghost" ${edCat === 0 ? 'disabled' : ''} onclick="edMoveCat(-1)">◀</button>
        <button class="btn small ghost" ${edCat === ED.categories.length - 1 ? 'disabled' : ''} onclick="edMoveCat(1)">▶</button>
        <button class="btn small red" onclick="edDelCat()">Kategorie löschen</button>
      </div>
      ${c.questions.map((q, i) => edQuestion(q, i)).join('')}
      <button class="btn gold" onclick="edAddQ()">+ Frage hinzufügen</button>` : '<p>Keine Kategorie vorhanden.</p>'}
    </div>
  </div>`;
}
function edQuestion(q, i) {
  const P = `ED.categories[${edCat}].questions[${i}]`;
  const opts = q.options || ['', '', '', ''];
  return `<div class="card ed-q">
    <div class="row">
      <label>Punkte <input type="number" step="50" min="50" value="${q.points}" style="width:90px" oninput="${P}.points=Number(this.value)"></label>
      <label>Art <select onchange="edType(${i},this.value)">
        <option value="open" ${q.type === 'open' ? 'selected' : ''}>Offene Frage</option>
        <option value="mc" ${q.type === 'mc' ? 'selected' : ''}>Multiple Choice (A–D)</option>
        <option value="challenge" ${q.type === 'challenge' ? 'selected' : ''}>Sport-Challenge</option></select></label>
      <label>${q.type === 'challenge' ? 'Übungsdauer (s)' : 'Eigene Zeit (s)'} <input type="number" min="5" value="${q.time || ''}" placeholder="Standard" style="width:100px" oninput="${P}.time=this.value?Number(this.value):undefined"></label>
      <span class="sp"></span><button class="btn small red" onclick="edDelQ(${i})">Löschen</button>
    </div>
    <label class="full">Frage / Aufgabe<textarea rows="2" oninput="${P}.question=this.value">${esc(q.question)}</textarea></label>
    ${q.type === 'mc' ? `<div class="ed-opts">${[0, 1, 2, 3].map(k => `<label class="ed-opt"><input type="radio" name="r${i}" ${q.answer === k ? 'checked' : ''} onchange="${P}.answer=${k}" title="richtige Antwort">
        <b>${'ABCD'[k]}</b><input type="text" value="${esc(opts[k] || '')}" oninput="${P}.options[${k}]=this.value"></label>`).join('')}</div>
        <div class="muted" style="font-size:.85rem">● = richtige Antwort</div>`
      : `<div class="row"><label style="flex:1">Lösung<input type="text" value="${esc(q.answer)}" oninput="${P}.answer=this.value"></label>
        ${q.type === 'open' ? `<label style="flex:1">Weitere richtige Schreibweisen (mit Komma)<input type="text" value="${esc((q.accept || []).join(', '))}" oninput="${P}.accept=this.value.split(',').map(x=>x.trim()).filter(Boolean)"></label>` : ''}</div>`}
    <div class="row"><label style="flex:1">Tipp (optional)<input type="text" value="${esc(q.hint || '')}" oninput="${P}.hint=this.value||undefined"></label>
      <label style="flex:1">Fun Fact zur Auflösung (optional)<input type="text" value="${esc(q.info || '')}" oninput="${P}.info=this.value||undefined"></label></div>
  </div>`;
}
function edType(i, type) {
  const q = ED.categories[edCat].questions[i];
  if (type === 'mc' && q.type !== 'mc') { q.options = q.options || [String(q.answer || ''), '', '', '']; q.answer = 0; delete q.accept; }
  if (type !== 'mc' && q.type === 'mc') { q.answer = q.options[q.answer] || ''; delete q.options; }
  q.type = type; renderEditor();
}
function edAddQ() {
  const c = ED.categories[edCat];
  const pts = c.questions.length ? Math.max(...c.questions.map(q => q.points)) + 100 : 100;
  c.questions.push({ points: pts, type: pts >= 300 ? 'mc' : 'open', question: '', answer: pts >= 300 ? 0 : '', options: pts >= 300 ? ['', '', '', ''] : undefined });
  renderEditor();
}
function edDelQ(i) { if (confirm('Diese Frage löschen?')) { ED.categories[edCat].questions.splice(i, 1); renderEditor(); } }
function edAddCat() { ED.categories.push({ id: 'kat' + Date.now().toString(36), name: 'Neue Kategorie', icon: '⭐', questions: [] }); edCat = ED.categories.length - 1; renderEditor(); }
function edDelCat() { if (confirm('Ganze Kategorie mit allen Fragen löschen?')) { ED.categories.splice(edCat, 1); edCat = Math.max(0, edCat - 1); renderEditor(); } }
function edMoveCat(d) { const a = ED.categories, j = edCat + d; [a[edCat], a[j]] = [a[j], a[edCat]]; edCat = j; renderEditor(); }

function edValidate() {
  const errs = [], ids = new Set();
  ED.categories.forEach(c => {
    if (!c.id) c.id = 'kat' + Math.random().toString(36).slice(2, 7);
    if (!c.questions.length) errs.push(`„${c.name}“ hat keine Fragen.`);
    c.questions.forEach((q, i) => {
      const where = `${c.name}, Frage ${i + 1}`;
      if (!q.question || !q.question.trim()) errs.push(`${where}: Fragetext fehlt.`);
      if (!(q.points > 0)) errs.push(`${where}: Punkte fehlen.`);
      if (q.type === 'mc') {
        q.options = (q.options || []).map(o => String(o || '').trim());
        if (q.options.filter(Boolean).length < 2) errs.push(`${where}: mindestens 2 Antwortmöglichkeiten nötig.`);
        if (!q.options[q.answer]) errs.push(`${where}: Die als richtig markierte Antwort ist leer.`);
        while (q.options.length && !q.options[q.options.length - 1]) q.options.pop();
      } else if (!String(q.answer || '').trim()) errs.push(`${where}: Lösung fehlt.`);
      let id = c.id + '-' + q.points, n = 2;
      while (ids.has(id)) id = c.id + '-' + q.points + '-' + n++;
      if (!q.id || ids.has(q.id)) q.id = id;
      ids.add(q.id);
    });
  });
  return errs;
}
function edSave() {
  const errs = edValidate();
  if (errs.length) return alert('Bitte noch korrigieren:\n\n• ' + errs.slice(0, 12).join('\n• '));
  if (ST && ST.current && !ED.categories.some(c => c.questions.some(q => q.id === ST.current.q.id)))
    return alert('Die gerade laufende Frage würde gelöscht. Bitte erst die Runde beenden.');
  localStorage.setItem(QSTORE, JSON.stringify(ED));
  Engine.setQuestions(JSON.parse(JSON.stringify(ED)));
  localStorage.setItem('wq_setname', (localStorage.getItem('wq_setname') || 'Fragen').replace(/ \(bearbeitet\)$/, '') + ' (bearbeitet)');
  toast('Fragen gespeichert ✓'); closeEditor();
}
function edExportJson() {
  edValidate();
  download('weihnachtsquiz-fragen.json', JSON.stringify(ED, null, 2), 'application/json');
  toast('Achtung: Die .json-Datei enthält die Lösungen im Klartext – nicht öffentlich hochladen!');
}
async function edExportEnc() {
  const errs = edValidate();
  if (errs.length) return alert('Bitte erst korrigieren:\n\n• ' + errs.slice(0, 12).join('\n• '));
  const pw = prompt('Neues Lehrkraft-Passwort für die Upload-Datei (mind. 6 Zeichen):');
  if (!pw) return;
  if (pw.length < 6) return alert('Bitte mindestens 6 Zeichen.');
  if (prompt('Passwort zur Kontrolle wiederholen:') !== pw) return alert('Die Passwörter stimmen nicht überein.');
  const enc = await Crypt.encrypt(ED, pw);
  download('fragen-eigene.enc.js', '// Verschlüsseltes Fragenset – ohne Passwort nicht lesbar.\n(window.FRAGEN_SETS = window.FRAGEN_SETS || []).push(' + JSON.stringify({ name: 'Eigene Fragen', enc }) + ');\n', 'text/javascript');
  alert('Datei „fragen-eigene.enc.js“ wurde heruntergeladen.\n\nLade sie in deinen Online-Ordner hoch (eine ältere Datei gleichen Namens wird ersetzt). Danach erscheint sie als Fragenset „Eigene Fragen“. Merke dir das Passwort!');
}
