import { expect, test } from 'claude-code/testing'

import { ciAusLaeufen, sitzungLesen, eigenerZustandNachRunde, cockpitAusListe, threadLinkFuer, ausVerlauf, checklisteLesen, ereignisseLesen, sitzungsId, taskAendern, taskAnlegen, taskIdAusErgebnis, taskPunkte, todosLesen, zaehlen, LEERE_TASKS } from './lib/aufgaben'

test('Projects-Checkliste: Kopf und Schritte mit ✓ ✱ ○', () => {
  const c = checklisteLesen('Thread-Cockpit: To-do-Listen\n\n✓ Code ansehen\n✱ Integration bauen\n○ PR öffnen')
  expect(c.titel).toBe('Thread-Cockpit: To-do-Listen')
  expect(c.punkte).toEqual([
    { text: 'Code ansehen', stand: 'fertig' },
    { text: 'Integration bauen', stand: 'dran' },
    { text: 'PR öffnen', stand: 'offen' },
  ])
  expect(zaehlen(c.punkte)).toEqual({ fertig: 1, dran: 1, offen: 1, gesamt: 3 })
})

test('TodoWrite-Liste', () => {
  expect(todosLesen([
    { content: 'A', status: 'completed', activeForm: 'a' },
    { content: 'B', status: 'in_progress', activeForm: 'b' },
    { content: '', status: 'pending', activeForm: '' },
  ])).toEqual([{ text: 'A', stand: 'fertig' }, { text: 'B', stand: 'dran' }])
})

test('Tasks: anlegen, ändern, löschen', () => {
  let s = taskAnlegen(LEERE_TASKS, '1', 'Erster')
  s = taskAnlegen(s, '2', 'Zweiter')
  s = taskAendern(s, '1', { status: 'completed' })
  s = taskAendern(s, '2', { status: 'deleted' })
  s = taskAendern(s, '3', { status: 'in_progress' })
  expect(taskPunkte(s)).toEqual([{ text: 'Erster', stand: 'fertig' }, { text: 'Aufgabe 3', stand: 'dran' }])
  expect(taskIdAusErgebnis({ task: { id: '7', subject: 'x' } })).toBe('7')
  expect(taskIdAusErgebnis('Task #12 created successfully')).toBe('12')
})

test('Verlauf: neueste Quelle zählt, Task-Kennungen aus den Ergebnissen', () => {
  const r = ausVerlauf([
    { id: 'a', name: 'mcp__hearthbot__update_progress_checklist', input: { text: 'Alt\n\n○ eins' }, zeit: '2026-11-28T10:00:00Z' },
    { id: 'b', name: 'TaskCreate', input: { subject: 'Tests' }, zeit: '2026-11-28T10:01:00Z' },
    { id: 'c', name: 'TaskUpdate', input: { taskId: '5', status: 'in_progress' }, zeit: '2026-11-28T10:02:00Z' },
  ], [{ id: 'b', text: 'Task #5 created successfully: Tests' }])
  expect(r).toMatchObject({ quelle: 'tasks', punkte: [{ text: 'Tests', stand: 'dran' }] })
  const r2 = ausVerlauf([
    { id: 'b', name: 'TodoWrite', input: { todos: [{ content: 'X', status: 'pending' }] }, zeit: '2026-11-28T10:00:00Z' },
    { id: 'a', name: 'mcp__hearthbot__update_progress_checklist', input: { text: 'Neu\n\n✓ eins\n✱ zwei' }, zeit: '2026-11-28T11:00:00Z' },
  ])
  expect(r2).toMatchObject({ quelle: 'checkliste', titel: 'Neu' })
  expect(ausVerlauf([])).toBeUndefined()
})

test('Seite von list_events lesen, auch in Datenmarkierungen eingebettet', () => {
  const seite = JSON.stringify({ ccr: { data: [
    { created_at: '2026-11-28T12:31:36Z', assistant: { internal_anthropic_catchall: { message: { content: [
      { type: 'tool_use', id: 't1', name: 'mcp__hearthbot__update_progress_checklist', input: { text: 'K\n\n✱ eins' } },
    ] } } } },
    { created_at: '2026-11-28T12:31:37Z', user: { internal_anthropic_catchall: { message: { content: [
      { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'Status updated.' }] },
    ] } } } },
  ], first_id: 'e1', has_more: true } })
  const r = ereignisseLesen(`<other-session nonce="x" untrusted="true">\nKopf:\n    ${seite}\n</other-session nonce="x">`)
  expect(r.aufrufe.length).toBe(1)
  expect(r.ergebnisse).toEqual([{ id: 't1', text: 'Status updated.' }])
  expect(r.erste).toBe('e1')
  expect(r.mehr).toBe(true)
  expect(ereignisseLesen('kaputt').aufrufe).toEqual([])
})

test('Sitzungskennung aus der Thread-Liste', () => {
  expect(sitzungsId('cse_01ABC')).toBe('session_01ABC')
  expect(sitzungsId('session_01ABC')).toBe('session_01ABC')
  expect(sitzungsId('cmsg_1')).toBeUndefined()
})

test('Thread-Link ohne Vorlage aus der Kennung', () => {
  expect(threadLinkFuer('cmsg_01PAejPUZ6NxjyJcfgUd3bgY76Yz39Cait9eyFfD8UinkX'))
    .toBe('https://claude.ai/code/project/chan_01PAejPUZ6NxjyJcfgUd3bgY?thread=cmsg_01PAejPUZ6NxjyJcfgUd3bgY76Yz39Cait9eyFfD8UinkX')
  expect(threadLinkFuer('x', 'https://a/{thread}')).toBe('https://a/x')
  expect(threadLinkFuer('sitzung')).toBeNull()
})

test('Cockpit-Seite in der Artifact-Liste finden, angeheftete zuerst', () => {
  const liste = [
    '- (mine, web page, not a Doc) Thread-Cockpit Entwurf — https://claude.ai/artifact/AAA — updated 2026-11-28',
    '- (mine, web page, not a Doc) Thread-Cockpit — https://claude.ai/artifact/BBB — updated 2026-11-28',
    '- (mine, web page, not a Doc, pinned) Thread-Cockpit — https://claude.ai/artifact/CCC — updated 2026-11-28',
  ].join('\n')
  expect(cockpitAusListe(liste)).toBe('https://claude.ai/artifact/CCC')
  expect(cockpitAusListe(liste.split('\n').slice(0, 2).join('\n'))).toBe('https://claude.ai/artifact/BBB')
  expect(cockpitAusListe('nichts')).toBeUndefined()
})

test('Zustand am Rundenende', () => {
  expect(eigenerZustandNachRunde('done')).toBe('done')
  expect(eigenerZustandNachRunde('blocked')).toBe('blocked')
  expect(eigenerZustandNachRunde('working')).toBe('review_ready')
  expect(eigenerZustandNachRunde(undefined)).toBe('review_ready')
})

test('CI-Stand aus Workflow-Läufen: Runde je Commit, Versuch, läuft/grün/rot', () => {
  const lauf = (sha: string, status: string, conclusion: string | null, t: string, attempt = 1) =>
    ({ head_sha: sha, status, conclusion, created_at: t, run_attempt: attempt, html_url: `https://github.com/x/y/actions/runs/${sha}${t}` })
  const text = (l: object[]) => `Daten: ${JSON.stringify({ total_count: l.length, workflow_runs: l })}`
  expect(ciAusLaeufen(text([]))).toEqual({ zustand: 'keine', lauf: 0, versuch: 0 })
  expect(ciAusLaeufen(text([lauf('a', 'completed', 'failure', '1'), lauf('b', 'in_progress', null, '2')]))).toMatchObject({ zustand: 'laeuft', lauf: 2, versuch: 1 })
  expect(ciAusLaeufen(text([lauf('a', 'completed', 'success', '1'), lauf('a', 'completed', 'failure', '2', 2)]))).toMatchObject({ zustand: 'rot', lauf: 1, versuch: 2 })
  expect(ciAusLaeufen(text([lauf('a', 'completed', 'failure', '1'), lauf('b', 'completed', 'success', '2'), lauf('c', 'completed', 'success', '3'), lauf('c', 'completed', 'skipped', '3')]))).toMatchObject({ zustand: 'gruen', lauf: 3 })
  expect(ciAusLaeufen('kaputt').zustand).toBe('keine')
})

test('get_session einer fremden Sitzung liefert Zustand, Kontext, Modell, Kosten, Repo und Checkliste', () => {
  const ccr = {
    title: 'Deploy prüfen', status_bucket: 'SESSION_STATUS_BUCKET_REVIEW_READY', updated_at: '2026-11-28T21:00:00Z',
    session_context: { model: 'claude-sonnet-5-5[1m]', sources: [{ git_repository: { url: 'https://github.com/BeZag84/fuerth_app' } }] },
    external_metadata: {
      context_usage: { used_tokens: 125000, max_tokens: 500000 }, effort_level: 'medium', last_served_model: 'claude-sonnet-5-5',
      usage: { cost_usd: 12.5 }, status: { text: 'Deploy\n\n✓ Build\n✱ Prüfen\n○ Melden' },
    },
  }
  const d = sitzungLesen(`<other-session nonce="x">\nKopf\n    ${JSON.stringify({ ccr })}\n</other-session nonce="x">`)
  expect(d).toMatchObject({ titel: 'Deploy prüfen', zustand: 'review_ready', kontext: 25, modell: 'claude-sonnet-5-5', effort: 'medium', kosten: 12.5, repo: 'BeZag84/fuerth_app' })
  expect(checklisteLesen(d?.checkliste ?? '').punkte.map(p => p.stand)).toEqual(['fertig', 'dran', 'offen'])
  expect(sitzungLesen('kaputt')).toBeUndefined()
})
