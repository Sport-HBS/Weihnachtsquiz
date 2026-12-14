// Spiel-Logik – läuft komplett im Browser des Smartboards.
// Die Team-Geräte bekommen nur „ihre“ Sicht geschickt (ohne Lösungen).
'use strict';
const Engine = (() => {
  const STORE = 'wq_spielstand_v2';
  const TEAM_COLORS = ['#e04848', '#2fa36b', '#e0a526', '#3d8fd6', '#a65fd1', '#e0739b', '#3cb7b0', '#d9772b', '#8a9a3a', '#6b7bd6'];
  const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  const rid = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
  const now = () => Date.now();
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const codeN = n => { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < n; i++) s += c[rnd(c.length)]; return s; };
  const code4 = () => codeN(4);
  const norm = s => String(s || '').toLowerCase().trim().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

  let Q = { categories: [] };
  let S = null;
  let onChange = () => { };
  let isConnected = () => false;
  let stealTimeout = null;

  function setQuestions(q) {
    Q = q;
    for (const c of Q.categories) {
      c.questions.sort((a, b) => a.points - b.points);
      for (const x of c.questions) { if (!x.id) x.id = c.id + '-' + x.points; if (!x.type) x.type = x.options ? 'mc' : 'open'; }
    }
    if (S) {
      const ids = Q.categories.map(c => c.id);
      S.activeCategories = S.activeCategories.filter(id => ids.includes(id));
      if (!S.activeCategories.length) S.activeCategories = ids;
    }
  }
  function findQ(qid) { for (const c of Q.categories) for (const q of c.questions) if (q.id === qid) return { q, c }; return null; }

  function fresh(keep) {
    return {
      roomId: (keep && keep.roomId) || codeN(6),
      hostKey: (keep && keep.hostKey) || rid(4),
      settings: (keep && keep.settings) || { questionTime: 30, stealTime: 15, wrongPenalty: 0.5, stealFactor: 1, challengePrep: 60 },
      students: [], teams: [], activeCategories: Q.categories.map(c => c.id),
      phase: 'setup', played: {}, turn: 0, current: null, events: [], eventSeq: (keep && keep.eventSeq) || 0, leader: null,
    };
  }
  function load() {
    try { S = JSON.parse(localStorage.getItem(STORE)); } catch { S = null; }
    if (!S || !S.roomId) S = fresh();
    if (S.settings.challengePrep == null) S.settings.challengePrep = 60;
    if (S.roundCount == null) S.roundCount = 0;
    if (S.phase === 'steal' && S.current && S.current.steal) {
      if (timerRemaining(S.current.steal.timer) <= 0) S.phase = 'stealClosed'; else scheduleStealClose();
    }
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { console.warn(e); } }
  function changed() { save(); onChange(); }

  function emit(ev) { ev.id = ++S.eventSeq; ev.at = now(); S.events.push(ev); if (S.events.length > 30) S.events = S.events.slice(-30); }
  const team = id => S.teams.find(t => t.id === id);
  const activeTeam = () => S.teams.length ? S.teams[S.turn % S.teams.length] : null;
  function addPoints(teamId, delta, reason) { const t = team(teamId); if (!t || !delta) return; t.score += delta; emit({ type: 'points', teamId, delta, reason }); }
  function checkLeader() {
    if (!S.teams.length) return;
    const max = Math.max(...S.teams.map(t => t.score)), top = S.teams.filter(t => t.score === max);
    const nl = (top.length === 1 && max > 0) ? top[0].id : null;
    if (nl && nl !== S.leader) emit({ type: 'lead', teamId: nl });
    S.leader = nl;
  }
  const openCount = () => Q.categories.filter(c => S.activeCategories.includes(c.id)).reduce((n, c) => n + c.questions.filter(q => !S.played[q.id]).length, 0);
  // Gleich viele Fragen für alle: Reichen die übrigen Fragen nicht mehr für eine volle Runde, spielen alle Teams sie gleichzeitig.
  const finalForAll = () => !!S.teams.length && (S.roundCount || 0) === 0 && openCount() > 0 && openCount() < S.teams.length;
  const turnId = () => (finalForAll() || (S.current && S.current.allMode) || !activeTeam()) ? null : activeTeam().id;
  const openLeft = () => Q.categories.filter(c => S.activeCategories.includes(c.id)).some(c => c.questions.some(q => !S.played[q.id]));

  // Timer
  const makeTimer = (sec, running = true) => ({ totalMs: sec * 1000, remainingMs: sec * 1000, running, endsAt: running ? now() + sec * 1000 : null });
  function timerRemaining(t) { return !t ? 0 : t.running ? Math.max(0, t.endsAt - now()) : t.remainingMs; }
  function pauseTimer(t) { if (t && t.running) { t.remainingMs = timerRemaining(t); t.running = false; t.endsAt = null; } }
  function resumeTimer(t) { if (t && !t.running && t.remainingMs > 0) { t.running = true; t.endsAt = now() + t.remainingMs; } }
  function addTime(t, sec) { if (!t) return; if (t.running) t.endsAt = Math.max(t.endsAt, now()) + sec * 1000; else t.remainingMs += sec * 1000; t.totalMs = Math.max(t.totalMs, timerRemaining(t)); }
  function scheduleStealClose() {
    clearTimeout(stealTimeout);
    if (S.phase !== 'steal' || !S.current) return;
    const t = S.current.steal.timer; if (!t.running) return;
    stealTimeout = setTimeout(() => {
      if (S.phase === 'steal' && timerRemaining(S.current.steal.timer) <= 0) closeSteal('time'); else scheduleStealClose();
    }, timerRemaining(t) + 250);
  }
  const eligible = () => S.teams.filter(t => t.id !== S.current.teamId);
  function closeSteal(why) {
    if (S.phase !== 'steal') return;
    clearTimeout(stealTimeout);
    pauseTimer(S.current.steal.timer); S.current.steal.timer.remainingMs = 0;
    S.phase = 'stealClosed'; emit({ type: 'sfx', sound: 'timeup', why });
    changed();
  }

  // ---------- Sichten ----------
  function pubTeams(members = true) {
    return S.teams.map(t => ({ id: t.id, name: t.name, color: t.color, score: t.score, members: members ? t.members : undefined, connected: isConnected(t.id), claimed: !!t.deviceToken }));
  }
  function grid() {
    return Q.categories.filter(c => S.activeCategories.includes(c.id)).map(c => ({ id: c.id, name: c.name, icon: c.icon,
      questions: c.questions.map(q => ({ id: q.id, points: q.points, type: q.type, played: S.played[q.id] || null })) }));
  }
  function qView(full) {
    const cur = S.current; if (!cur) return null;
    const f = findQ(cur.qid); if (!f) return null;
    const { q, c } = f, revealed = S.phase === 'reveal';
    const v = { id: q.id, category: c.name, icon: c.icon, points: q.points, type: q.type, question: q.question,
      options: q.type === 'mc' ? q.options : null, hint: cur.hintShown ? (q.hint || null) : null, hasHint: !!q.hint, time: q.time || null };
    if (full || revealed) { v.answer = q.type === 'mc' ? q.options[q.answer] : q.answer; v.answerIndex = q.type === 'mc' ? q.answer : null; v.info = q.info || null; }
    return v;
  }
  function hostView(full) {
    const cur = S.current;
    const v = {
      role: full ? 'teacher' : 'board', phase: S.phase, settings: S.settings, students: S.students,
      teams: pubTeams(), turnTeamId: turnId(), grid: grid(), finalForAll: finalForAll(), openCount: openCount(),
      allCategories: Q.categories.map(c => ({ id: c.id, name: c.name, icon: c.icon, count: c.questions.length })),
      activeCategories: S.activeCategories, questionsLeft: openLeft(), events: S.events, serverNow: now(),
      roomId: S.roomId, hostKey: S.hostKey, teamCodes: Object.fromEntries(S.teams.map(t => [t.id, t.code])),
    };
    if (full) v.allQuestions = Q.categories.map(c => ({ id: c.id, name: c.name, icon: c.icon,
      questions: c.questions.map(q => ({ id: q.id, points: q.points, type: q.type, question: q.question, answer: q.type === 'mc' ? q.options[q.answer] : q.answer, played: S.played[q.id] || null })) }));
    if (cur) {
      v.current = { teamId: cur.teamId, timer: cur.timer, hintShown: cur.hintShown, result: cur.result, q: qView(full), awarded: cur.awarded || {}, steal: null,
        allMode: !!cur.allMode, exercise: !!cur.exercise, mainAnswer: cur.mainAnswer ?? null };
      if (cur.steal) {
        const open = full || S.phase === 'stealReview' || S.phase === 'reveal';
        v.current.steal = {
          timer: cur.steal.timer, eligible: eligible().map(t => t.id),
          submitted: Object.fromEntries(Object.keys(cur.steal.answers).map(id => [id, true])),
          answers: open ? Object.fromEntries(Object.entries(cur.steal.answers).map(([id, a]) => [id, a.display])) : null,
          verdicts: open ? cur.steal.verdicts : null,
        };
      }
    }
    return v;
  }
  function teamView(teamId) {
    const t = team(teamId);
    if (!t) return { role: 'team', phase: 'kicked', serverNow: now() };
    const cur = S.current;
    const v = { role: 'team', phase: S.phase, me: { id: t.id, name: t.name, color: t.color, score: t.score, members: t.members },
      teams: pubTeams(false), turnTeamId: turnId(), finalForAll: finalForAll(),
      events: S.events.filter(e => e.type === 'points' || e.type === 'lead' || e.type === 'stealStart'), serverNow: now() };
    if (cur && ['question', 'judgedWrong', 'steal', 'stealClosed', 'stealReview', 'reveal'].includes(S.phase)) {
      v.current = { teamId: cur.teamId, timer: cur.timer, q: qView(false), result: cur.result, allMode: !!cur.allMode, exercise: !!cur.exercise,
        mainAnswer: cur.mainAnswer ?? null, canAnswerMain: S.phase === 'question' && t.id === cur.teamId && cur.q_type === 'mc' && cur.mainAnswer == null };
      if (cur.steal) {
        const mine = cur.steal.answers[t.id];
        v.current.steal = { timer: cur.steal.timer, canAnswer: S.phase === 'steal' && t.id !== cur.teamId && !mine && cur.q_type !== 'challenge',
          eligible: t.id !== cur.teamId, myAnswer: mine ? mine.display : null };
      }
      if (S.phase === 'reveal') v.current.myPoints = (cur.awarded || {})[t.id] || 0;
    }
    return v;
  }

  // ---------- Aktionen der Lehrkraft ----------
  function createTeams(names, count) {
    count = Math.max(2, Math.min(10, Number(count) || 4));
    const mixed = shuffle(names), old = S.teams, teams = [];
    for (let i = 0; i < count; i++) {
      const p = old[i];
      teams.push({ id: p ? p.id : 't' + rid(3), name: p && p.customName ? p.name : `Team ${i + 1}`, customName: p ? !!p.customName : false,
        code: p ? p.code : code4(), deviceToken: p ? p.deviceToken : null, color: TEAM_COLORS[i % TEAM_COLORS.length], members: [], score: 0 });
    }
    mixed.forEach((n, i) => teams[i % count].members.push(n));
    S.teams = teams;
  }
  const host = {
    setStudents({ text, teamCount }) {
      const names = String(text || '').split(/\r?\n|;|,/).map(s => s.trim()).filter(Boolean);
      if (names.length < 2) throw new Error('Bitte mindestens 2 Namen eintragen.');
      S.students = names; createTeams(names, teamCount);
    },
    reshuffle() { if (!S.students.length) throw new Error('Keine Namen vorhanden.'); createTeams(S.students, S.teams.length); },
    renameTeam({ teamId, name }) { const t = team(teamId); if (!t) return; t.name = String(name || '').trim().slice(0, 30) || t.name; t.customName = true; },
    moveMember({ name, toTeamId }) { const to = team(toTeamId); if (!to) return; for (const t of S.teams) t.members = t.members.filter(m => m !== name); to.members.push(name); },
    setSettings(s) {
      const st = S.settings;
      if (s.questionTime != null) st.questionTime = Math.max(5, Math.min(300, Number(s.questionTime) || 30));
      if (s.stealTime != null) st.stealTime = Math.max(5, Math.min(120, Number(s.stealTime) || 15));
      if (s.wrongPenalty != null) st.wrongPenalty = Math.max(0, Math.min(1, Number(s.wrongPenalty)));
      if (s.challengePrep != null) st.challengePrep = Math.max(10, Math.min(600, Number(s.challengePrep) || 60));
      if (s.stealFactor != null) st.stealFactor = Math.max(0, Math.min(1, Number(s.stealFactor)));
    },
    setCategories({ ids }) { const v = Q.categories.map(c => c.id); S.activeCategories = v.filter(id => (ids || []).includes(id)); if (!S.activeCategories.length) S.activeCategories = v; },
    openLobby() { if (S.teams.length < 2) throw new Error('Erst Teams bilden.'); S.phase = 'lobby'; },
    backToSetup() { if (['lobby', 'setup'].includes(S.phase)) S.phase = 'setup'; },
    startGame() { if (S.teams.length < 2) throw new Error('Erst Teams bilden.'); S.phase = 'board'; S.turn = rnd(S.teams.length); S.roundCount = 0; S.current = null; emit({ type: 'sfx', sound: 'start' }); },
    selectQuestion({ qid }) {
      if (S.phase !== 'board') throw new Error('Gerade kann keine Frage gewählt werden.');
      const f = findQ(qid); if (!f) throw new Error('Frage nicht gefunden.');
      if (S.played[qid]) throw new Error('Frage wurde schon gespielt.');
      const ch = f.q.type === 'challenge';
      if (finalForAll()) {
        // Frage für alle Teams gleichzeitig (läuft wie eine Steal-Runde mit allen Teams)
        const sec = ch ? (f.q.time || S.settings.challengePrep) : S.settings.questionTime;
        S.current = { qid, teamId: null, allMode: true, q_type: f.q.type, timer: makeTimer(sec), hintShown: false, result: null, awarded: {},
          steal: { timer: makeTimer(sec, !ch), answers: {}, verdicts: {} } };
        S.phase = 'steal'; emit({ type: 'stealStart' }); emit({ type: 'sfx', sound: 'steal' });
        return;
      }
      S.current = { qid, teamId: activeTeam().id, q_type: f.q.type, timer: makeTimer(ch ? S.settings.challengePrep : (f.q.time || S.settings.questionTime)),
        exercise: false, hintShown: false, steal: null, result: null, awarded: {}, mainAnswer: null };
      S.phase = 'question'; emit({ type: 'sfx', sound: 'open' });
    },
    timerPause() { if (!S.current) return; pauseTimer(S.phase === 'steal' ? S.current.steal.timer : S.current.timer); if (S.phase === 'steal') clearTimeout(stealTimeout); },
    timerResume() { if (!S.current) return; resumeTimer(S.phase === 'steal' ? S.current.steal.timer : S.current.timer); },
    timerRestart() {
      if (!S.current || S.phase !== 'question') return;
      const q = findQ(S.current.qid).q;
      S.current.timer = makeTimer(q.type === 'challenge' ? (S.current.exercise ? (q.time || 60) : S.settings.challengePrep) : (q.time || S.settings.questionTime));
    },
    startExercise() {
      // Zweiter Timer bei Sport-Challenges: erst Vorbereitung, dann die eigentliche Übung
      if (!S.current) return;
      const q = findQ(S.current.qid).q;
      if (q.type !== 'challenge') return;
      S.current.exercise = true;
      const t = makeTimer(q.time || 60);
      if (S.current.allMode) S.current.steal.timer = t; else S.current.timer = t;
      emit({ type: 'sfx', sound: 'start' });
    },
    timerAdd({ sec }) { if (!S.current) return; addTime(S.phase === 'steal' ? S.current.steal.timer : S.current.timer, Number(sec) || 10); },
    showHint() { if (S.current) S.current.hintShown = true; },
    judge({ correct }) {
      if (S.phase !== 'question') throw new Error('Keine offene Frage.');
      const f = findQ(S.current.qid); pauseTimer(S.current.timer);
      if (correct) {
        S.current.result = 'correct'; S.current.awarded[S.current.teamId] = f.q.points;
        addPoints(S.current.teamId, f.q.points, 'richtig'); emit({ type: 'sfx', sound: 'correct' }); S.phase = 'reveal';
      } else {
        S.current.result = 'wrong';
        const pen = Math.round(f.q.points * S.settings.wrongPenalty);
        if (pen) { S.current.awarded[S.current.teamId] = -pen; addPoints(S.current.teamId, -pen, 'falsch'); }
        emit({ type: 'sfx', sound: 'wrong' }); S.phase = 'judgedWrong';
      }
      checkLeader();
    },
    startSteal() {
      if (S.current && S.current.allMode) throw new Error('Diese Frage spielen ohnehin alle Teams.');
      if (S.phase !== 'judgedWrong') throw new Error('Steal-Runde nur nach falscher Antwort.');
      if (findQ(S.current.qid).q.type === 'challenge') throw new Error('Bei Sport-Challenges gibt es keine Steal-Runde.');
      S.current.steal = { timer: makeTimer(S.settings.stealTime), answers: {}, verdicts: {} };
      S.phase = 'steal'; emit({ type: 'stealStart' }); emit({ type: 'sfx', sound: 'steal' });
    },
    closeSteal() { closeSteal('manual'); },
    revealSteal() { if (S.phase !== 'stealClosed') throw new Error('Steal-Runde ist noch nicht geschlossen.'); S.phase = 'stealReview'; emit({ type: 'sfx', sound: 'reveal' }); },
    setVerdict({ teamId, correct }) {
      if (S.phase !== 'stealReview') throw new Error('Gerade nicht möglich.');
      if (!eligible().some(t => t.id === teamId)) return;
      S.current.steal.verdicts[teamId] = !!correct;
    },
    awardSteal() {
      if (S.phase !== 'stealReview') throw new Error('Gerade nicht möglich.');
      const f = findQ(S.current.qid), pts = S.current.allMode ? f.q.points : Math.round(f.q.points * S.settings.stealFactor);
      let w = 0;
      for (const [tid, ok] of Object.entries(S.current.steal.verdicts)) if (ok && tid !== S.current.teamId) { S.current.awarded[tid] = pts; addPoints(tid, pts, 'steal'); w++; }
      S.current.result = w ? 'stolen' : 'wrong'; emit({ type: 'sfx', sound: w ? 'correct' : 'wrong' }); checkLeader(); S.phase = 'reveal';
    },
    skipSteal() { if (!['judgedWrong', 'stealClosed'].includes(S.phase)) throw new Error('Gerade nicht möglich.'); S.phase = 'reveal'; emit({ type: 'sfx', sound: 'reveal' }); },
    nextTurn() {
      if (S.phase !== 'reveal') throw new Error('Erst die Lösung zeigen.');
      const c = S.current;
      S.played[c.qid] = { teamId: c.teamId, result: c.result, winners: Object.keys(c.awarded).filter(k => c.awarded[k] > 0) };
      if (!c.allMode) { S.turn = (S.turn + 1) % S.teams.length; S.roundCount = ((S.roundCount || 0) + 1) % S.teams.length; }
      S.current = null;
      S.phase = openLeft() ? 'board' : 'final'; if (S.phase === 'final') emit({ type: 'sfx', sound: 'fanfare' });
    },
    cancelQuestion() {
      if (!S.current) return;
      for (const [tid, p] of Object.entries(S.current.awarded || {})) addPoints(tid, -p, 'storno');
      clearTimeout(stealTimeout); S.current = null; S.phase = 'board'; checkLeader();
    },
    adjustScore({ teamId, delta }) { addPoints(teamId, Math.round(Number(delta) || 0), 'korrektur'); checkLeader(); },
    setScore({ teamId, score }) { const t = team(teamId); if (t) { addPoints(teamId, Math.round(Number(score) || 0) - t.score, 'korrektur'); checkLeader(); } },
    setTurn({ teamId }) { const i = S.teams.findIndex(t => t.id === teamId); if (i >= 0 && !S.current) S.turn = i; },
    togglePlayed({ qid }) {
      if (S.current && S.current.qid === qid) throw new Error('Frage läuft gerade.');
      if (S.played[qid]) delete S.played[qid]; else S.played[qid] = { teamId: null, result: 'skipped', winners: [] };
      if (S.phase === 'final' && openLeft()) S.phase = 'board';
    },
    releaseDevice({ teamId }) { const t = team(teamId); if (!t) return; t.deviceToken = null; t.code = code4(); Engine.onKick(teamId); },
    endGame() { clearTimeout(stealTimeout); S.current = null; S.phase = 'final'; emit({ type: 'sfx', sound: 'fanfare' }); },
    backToGame() { if (S.phase === 'final' && openLeft()) S.phase = 'board'; },
    resetGame({ keepTeams }) {
      clearTimeout(stealTimeout);
      if (keepTeams) { for (const t of S.teams) t.score = 0; S.played = {}; S.current = null; S.turn = 0; S.roundCount = 0; S.leader = null; S.events = []; S.phase = 'lobby'; }
      else { const ids = S.teams.map(t => t.id); S = fresh(S); ids.forEach(id => Engine.onKick(id)); }
    },
  };

  // ---------- Aktionen der Teams ----------
  const teamAct = {
    rename(t, { name }) {
      if (!['setup', 'lobby'].includes(S.phase)) throw new Error('Name kann nur vor dem Start geändert werden.');
      const n = String(name || '').trim().slice(0, 30); if (!n) throw new Error('Name fehlt.');
      t.name = n; t.customName = true;
    },
    answerMain(t, { value }) {
      // Das aktive Team tippt bei Multiple Choice die Antwort selbst auf dem iPad an
      const cur = S.current;
      if (S.phase !== 'question' || !cur || cur.teamId !== t.id) throw new Error('Ihr seid gerade nicht dran.');
      const q = findQ(cur.qid).q;
      if (q.type !== 'mc') throw new Error('Diese Frage beantwortet ihr mündlich.');
      if (cur.mainAnswer != null) throw new Error('Ihr habt schon geantwortet.');
      const i = Number(value);
      if (!(i >= 0 && i < q.options.length)) throw new Error('Ungültige Auswahl.');
      cur.mainAnswer = i; pauseTimer(cur.timer);
      emit({ type: 'sfx', sound: 'submit', teamId: t.id });
      // kurze Spannungspause, dann automatisch auswerten
      setTimeout(() => {
        if (S.phase === 'question' && S.current === cur) { try { host.judge({ correct: i === q.answer }); } catch { } changed(); }
      }, 2200);
    },
    submitSteal(t, { value }) {
      if (S.phase !== 'steal' || !S.current || !S.current.steal) throw new Error('Die Antwortzeit ist vorbei.');
      if (t.id === S.current.teamId) throw new Error('Euer Team darf bei dieser Frage nicht stehlen.');
      const st = S.current.steal;
      if (st.timer.running && timerRemaining(st.timer) <= 0) throw new Error('Die Antwortzeit ist vorbei.');
      if (st.answers[t.id]) throw new Error('Ihr habt schon geantwortet.');
      const q = findQ(S.current.qid).q;
      if (q.type === 'challenge') throw new Error('Bei der Challenge bewertet die Lehrkraft.');
      let display;
      if (q.type === 'mc') {
        const i = Number(value);
        if (!(i >= 0 && i < q.options.length)) throw new Error('Ungültige Auswahl.');
        display = 'ABCD'[i] + ') ' + q.options[i];
        st.verdicts[t.id] = i === q.answer; // automatisch geprüft
      } else {
        display = String(value || '').trim().slice(0, 200);
        if (!display) throw new Error('Bitte eine Antwort eingeben.');
        st.verdicts[t.id] = [q.answer, ...(q.accept || [])].map(norm).includes(norm(display)); // Vorschlag
      }
      st.answers[t.id] = { display, at: now() };
      emit({ type: 'sfx', sound: 'submit', teamId: t.id });
      if (eligible().every(x => st.answers[x.id])) setTimeout(() => closeSteal('all'), 600);
    },
  };

  return {
    onKick: () => { },
    init(questions, changeCb, connectedFn) { setQuestions(questions); onChange = changeCb; isConnected = connectedFn; load(); scheduleStealClose(); save(); },
    setQuestions(q) { setQuestions(q); changed(); },
    hostAction(name, data) {
      const fn = host[name]; if (!fn) throw new Error('Unbekannte Aktion');
      fn(data || {}); scheduleStealClose(); changed();
    },
    join(code, token) {
      const t = S.teams.find(x => x.code === String(code || '').toUpperCase().trim());
      if (!t) throw new Error('Code unbekannt. Bitte prüfen!');
      if (t.deviceToken && t.deviceToken !== token) throw new Error(`„${t.name}“ ist schon mit einem anderen Gerät verbunden. Die Lehrkraft kann das Gerät im Lehrkraft-Menü freigeben.`);
      if (!t.deviceToken) t.deviceToken = rid(12);
      changed();
      return { token: t.deviceToken, teamId: t.id };
    },
    teamByToken(token) { return token ? S.teams.find(t => t.deviceToken && t.deviceToken === token) : null; },
    teamAction(teamId, name, data) {
      const t = team(teamId); if (!t) throw new Error('Team nicht gefunden.');
      const fn = teamAct[name]; if (!fn) throw new Error('Unbekannte Aktion');
      fn(t, data || {}); changed();
    },
    hostView, teamView,
    get roomId() { return S.roomId; }, get hostKey() { return S.hostKey; },
    newRoom() { S.roomId = codeN(6); for (const t of S.teams) t.deviceToken = null; save(); },
  };
})();
