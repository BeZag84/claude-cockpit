// Reine Logik ohne Engine: die interne Aufgabenliste eines Threads lesen.
//
// Drei Quellen, je nachdem, wie der Thread seine Schritte führt:
// - checkliste: die sichtbare Fortschrittsliste in Projects-Threads
//   (mcp__hearthbot__update_progress_checklist, Zeilen mit ✓ ✱ ○)
// - todo: die To-do-Liste von Claude Code (TodoWrite, immer die ganze Liste)
// - tasks: die Aufgabenliste von Claude Code (TaskCreate/TaskUpdate, Schritt für Schritt)
// Es zählt immer die zuletzt geänderte Quelle.

export type Stand = 'fertig' | 'dran' | 'offen'
export type Quelle = 'checkliste' | 'todo' | 'tasks'
export type Punkt = { text: string; stand: Stand }

export type Aufgaben = {
  quelle: Quelle
  titel?: string
  punkte: Punkt[]
  /** Zeitpunkt der letzten Änderung (ISO) */
  geaendert: string
}

/** Aufgaben-Stand aus Claude Codes Task-Liste: id → Eintrag, in Reihenfolge des Anlegens. */
export type TaskStand = { reihe: string[]; eintraege: Record<string, { text: string; stand: Stand | 'geloescht' }> }

export const LEERE_TASKS: TaskStand = { reihe: [], eintraege: {} }

export function zaehlen(punkte: readonly Punkt[]): { fertig: number; dran: number; offen: number; gesamt: number } {
  const fertig = punkte.filter(p => p.stand === 'fertig').length
  const dran = punkte.filter(p => p.stand === 'dran').length
  return { fertig, dran, offen: punkte.length - fertig - dran, gesamt: punkte.length }
}

const ZEICHEN: Record<string, Stand> = {
  '✓': 'fertig', '✔': 'fertig', '☑': 'fertig', '[x]': 'fertig', '[X]': 'fertig',
  '✱': 'dran', '◐': 'dran', '[~]': 'dran',
  '○': 'offen', '◯': 'offen', '☐': 'offen', '[ ]': 'offen',
}

/** Liest den Text einer Fortschrittsliste: Kopfzeile, Leerzeile, dann je Schritt eine Zeile mit ✓ ✱ ○. */
export function checklisteLesen(text: string): { titel?: string; punkte: Punkt[] } {
  const punkte: Punkt[] = []
  const kopf: string[] = []
  for (const roh of text.split('\n')) {
    const zeile = roh.trim().replace(/^[-*]\s+/, '')
    if (!zeile) continue
    const zeichen = Object.keys(ZEICHEN).find(z => zeile.startsWith(z))
    if (zeichen) {
      const rest = zeile.slice(zeichen.length).trim()
      if (rest) punkte.push({ text: rest, stand: ZEICHEN[zeichen] as Stand })
    } else if (punkte.length === 0) {
      kopf.push(zeile)
    }
  }
  return { titel: kopf.length ? kopf.join(' ') : undefined, punkte }
}

const TODO_STAND: Record<string, Stand> = { completed: 'fertig', in_progress: 'dran', pending: 'offen' }

export function todosLesen(todos: readonly { content?: string; status?: string; activeForm?: string }[]): Punkt[] {
  return todos
    .filter(t => typeof t.content === 'string' && t.content.trim() !== '')
    .map(t => ({ text: String(t.content).trim(), stand: TODO_STAND[t.status ?? ''] ?? 'offen' }))
}

/** Eine angelegte Aufgabe eintragen. */
export function taskAnlegen(s: TaskStand, id: string, text: string): TaskStand {
  const reihe = s.reihe.includes(id) ? s.reihe : [...s.reihe, id]
  return { reihe, eintraege: { ...s.eintraege, [id]: { text, stand: 'offen' } } }
}

/** Eine Änderung (Status, Titel) eintragen; unbekannte Kennungen werden mit Platzhalter angelegt. */
export function taskAendern(s: TaskStand, id: string, aenderung: { status?: string; subject?: string }): TaskStand {
  const alt = s.eintraege[id] ?? { text: `Aufgabe ${id}`, stand: 'offen' as const }
  const stand =
    aenderung.status === 'deleted' ? 'geloescht'
    : aenderung.status ? TODO_STAND[aenderung.status] ?? alt.stand
    : alt.stand
  const reihe = s.reihe.includes(id) ? s.reihe : [...s.reihe, id]
  return { reihe, eintraege: { ...s.eintraege, [id]: { text: aenderung.subject?.trim() || alt.text, stand } } }
}

export function taskPunkte(s: TaskStand): Punkt[] {
  return s.reihe
    .map(id => s.eintraege[id])
    .filter((e): e is { text: string; stand: Stand } => e !== undefined && e.stand !== 'geloescht')
}

/** Kennung einer neu angelegten Aufgabe aus dem Ergebnis von TaskCreate (Objekt oder Text „Task #3 created“). */
export function taskIdAusErgebnis(r: unknown): string | undefined {
  const o = r as { task?: { id?: unknown } } | undefined
  if (o && typeof o === 'object' && o.task && (typeof o.task.id === 'string' || typeof o.task.id === 'number')) {
    return String(o.task.id)
  }
  const text = typeof r === 'string' ? r : JSON.stringify(r ?? '')
  const m = /#\s?(\d+)/.exec(text) ?? /"id"\s*:\s*"?(\d+)/.exec(text)
  return m ? m[1] : undefined
}

// ---------------------------------------------------------------- Sitzungsverlauf

/** Ein Werkzeugaufruf aus dem Verlauf einer Sitzung. */
export type Aufruf = { id: string; name: string; input: Record<string, unknown>; zeit: string }
/** Ein Werkzeugergebnis aus dem Verlauf (für die Kennung neuer Tasks). */
export type Ergebnis = { id: string; text: string }

/** Zieht Werkzeugaufrufe und -ergebnisse aus einer Seite von list_events (claude-code-remote). */
export function ereignisseLesen(text: string): { aufrufe: Aufruf[]; ergebnisse: Ergebnis[]; erste?: string; mehr: boolean } {
  const start = text.indexOf('{"ccr"')
  const ende = text.lastIndexOf('}')
  if (start < 0 || ende < start) return { aufrufe: [], ergebnisse: [], mehr: false }
  let j: { ccr?: { data?: unknown[]; first_id?: string; has_more?: boolean } }
  try {
    j = JSON.parse(text.slice(start, ende + 1))
  } catch {
    return { aufrufe: [], ergebnisse: [], mehr: false }
  }
  const aufrufe: Aufruf[] = []
  const ergebnisse: Ergebnis[] = []
  for (const ev of j.ccr?.data ?? []) {
    const e = ev as Record<string, unknown>
    const zeit = String(e.created_at ?? '')
    for (const art of ['assistant', 'user'] as const) {
      const inhalt = ((e[art] as { internal_anthropic_catchall?: { message?: { content?: unknown } } } | undefined)
        ?.internal_anthropic_catchall?.message?.content)
      if (!Array.isArray(inhalt)) continue
      for (const c of inhalt as Record<string, unknown>[]) {
        if (c.type === 'tool_use' && typeof c.name === 'string') {
          aufrufe.push({ id: String(c.id ?? ''), name: c.name, input: (c.input ?? {}) as Record<string, unknown>, zeit })
        } else if (c.type === 'tool_result') {
          const t = Array.isArray(c.content)
            ? (c.content as { text?: string }[]).map(x => x.text ?? '').join('\n')
            : String(c.content ?? '')
          ergebnisse.push({ id: String(c.tool_use_id ?? ''), text: t })
        }
      }
    }
  }
  return { aufrufe, ergebnisse, erste: j.ccr?.first_id, mehr: j.ccr?.has_more === true }
}

const CHECKLISTE = 'mcp__hearthbot__update_progress_checklist'
export const AUFGABEN_WERKZEUGE = [CHECKLISTE, 'TodoWrite', 'TaskCreate', 'TaskUpdate'] as const

/** Ob der Verlauf schon eine vollständige Liste enthält (Checkliste oder TodoWrite), älteres also nicht mehr zählt. */
export function hatVolleListe(aufrufe: readonly Aufruf[]): boolean {
  return aufrufe.some(a => a.name === CHECKLISTE || a.name === 'TodoWrite')
}

/**
 * Baut aus Werkzeugaufrufen (alt nach neu) den letzten Stand der Aufgabenliste.
 * Der zuletzt benutzte Weg zählt: eine neue Checkliste ersetzt eine ältere To-do-Liste und umgekehrt.
 */
export function ausVerlauf(aufrufe: readonly Aufruf[], ergebnisse: readonly Ergebnis[] = []): Aufgaben | undefined {
  const ergebnis = new Map(ergebnisse.map(e => [e.id, e.text]))
  let tasks = LEERE_TASKS
  let tasksZeit = ''
  let voll: Aufgaben | undefined
  let laufendeNummer = 0
  for (const a of aufrufe) {
    if (a.name === CHECKLISTE && typeof a.input.text === 'string') {
      const c = checklisteLesen(a.input.text)
      if (c.punkte.length) voll = { quelle: 'checkliste', titel: c.titel, punkte: c.punkte, geaendert: a.zeit }
    } else if (a.name === 'TodoWrite' && Array.isArray(a.input.todos)) {
      voll = { quelle: 'todo', punkte: todosLesen(a.input.todos as never[]), geaendert: a.zeit }
    } else if (a.name === 'TaskCreate' && typeof a.input.subject === 'string') {
      laufendeNummer++
      const id = taskIdAusErgebnis(ergebnis.get(a.id)) ?? String(laufendeNummer)
      tasks = taskAnlegen(tasks, id, a.input.subject)
      tasksZeit = a.zeit
    } else if (a.name === 'TaskUpdate' && a.input.taskId !== undefined) {
      tasks = taskAendern(tasks, String(a.input.taskId), a.input as { status?: string; subject?: string })
      tasksZeit = a.zeit
    }
  }
  const t = taskPunkte(tasks)
  const ausTasks: Aufgaben | undefined = t.length ? { quelle: 'tasks', punkte: t, geaendert: tasksZeit } : undefined
  if (voll && ausTasks) return voll.geaendert >= ausTasks.geaendert ? voll : ausTasks
  return voll ?? ausTasks
}

/** Kennung der Sitzung zu einem Projects-Thread: list_threads liefert „cse_…“, der Verlauf braucht „session_…“. */
export function sitzungsId(id: string | undefined): string | undefined {
  if (!id) return undefined
  if (id.startsWith('session_')) return id
  if (id.startsWith('cse_')) return `session_${id.slice(4)}`
  return undefined
}

// ---------------------------------------------------------------- Einrichtung ohne Handarbeit

/**
 * Link zu einem Projects-Thread. Mit Vorlage ({thread}) wie eingestellt; sonst aus der Kennung:
 * Thread-Kennungen beginnen mit derselben Zeichenfolge wie die Projekt-Kennung
 * (cmsg_01PAejPUZ6NxjyJcfgUd3bgY… gehört zu chan_01PAejPUZ6NxjyJcfgUd3bgY).
 */
export function threadLinkFuer(id: string, vorlage?: string): string | null {
  if (vorlage) return vorlage.replace('{thread}', id)
  const m = /^cmsg_([A-Za-z0-9]{24})[A-Za-z0-9]+$/.exec(id)
  return m ? `https://claude.ai/code/project/chan_${m[1]}?thread=${id}` : null
}

/** Sucht in der Artifact-Liste die Cockpit-Seite („Thread-Cockpit“), angeheftete zuerst. */
export function cockpitAusListe(text: string): string | undefined {
  const treffer: { url: string; angeheftet: boolean }[] = []
  for (const zeile of text.split('\n')) {
    const m = /^\s*-\s*\(([^)]*)\)\s*Thread-Cockpit\s+—\s+(https:\/\/claude\.ai\/artifact\/[A-Za-z0-9]+)/.exec(zeile)
    if (m && m[2]) treffer.push({ url: m[2], angeheftet: /pinned/.test(m[1] ?? '') })
  }
  return (treffer.find(t => t.angeheftet) ?? treffer[0])?.url
}

/**
 * Zustand, den ein Thread am Ende seiner Runde selbst meldet. Ohne besonderes Ereignis wartet er
 * auf die nächste Nachricht: „review_ready“ (bereit zur Prüfung), wie Projects es nach einer Antwort zeigt.
 */
export function eigenerZustandNachRunde(ende: 'done' | 'blocked' | 'working' | undefined): 'done' | 'blocked' | 'review_ready' {
  return ende === 'done' ? 'done' : ende === 'blocked' ? 'blocked' : 'review_ready'
}

// ---------------------------------------------------------------- Pull Requests und CI

export type CiStand = {
  /** laeuft: ein Lauf wartet oder läuft; gruen/rot: letzter Lauf fertig; keine: keine Läufe für den Branch */
  zustand: 'laeuft' | 'gruen' | 'rot' | 'keine'
  /** wievielte CI-Runde auf diesem Branch (je Commit eine Runde, egal wie viele Workflows) */
  lauf: number
  /** Wiederholung des letzten Laufs (run_attempt), 1 = erster Versuch */
  versuch: number
  url?: string
  /** Wann der Stand von GitHub gelesen wurde (ISO), damit die Seite veraltete Stände erkennt. */
  geprueft?: string
}

type Lauf = { head_sha?: string; status?: string; conclusion?: string | null; run_attempt?: number; created_at?: string; html_url?: string }

/** Wertet die Workflow-Läufe eines PR-Branches aus (Antwort von actions_list / list_workflow_runs). */
export function ciAusLaeufen(text: string): CiStand {
  let laeufe: Lauf[] = []
  try {
    const start = text.indexOf('{')
    const j = JSON.parse(start >= 0 ? text.slice(start, text.lastIndexOf('}') + 1) : '{}') as { workflow_runs?: Lauf[] }
    laeufe = j.workflow_runs ?? []
  } catch {
    laeufe = []
  }
  if (laeufe.length === 0) return { zustand: 'keine', lauf: 0, versuch: 0 }
  const shas = [...new Set(laeufe.map(l => l.head_sha ?? ''))].filter(Boolean)
  const neu = [...laeufe].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const neuesterSha = neu[0]?.head_sha
  const runde = neu.filter(l => l.head_sha === neuesterSha)
  const laeuft = runde.some(l => l.status !== 'completed')
  const rot = runde.some(l => l.status === 'completed' && l.conclusion && !['success', 'skipped', 'neutral'].includes(l.conclusion))
  const vorne = runde.find(l => l.status !== 'completed') ?? runde.find(l => l.conclusion && l.conclusion !== 'success') ?? runde[0]
  return {
    zustand: laeuft ? 'laeuft' : rot ? 'rot' : 'gruen',
    lauf: Math.max(1, shas.length),
    versuch: Math.max(1, ...runde.map(l => l.run_attempt ?? 1)),
    url: vorne?.html_url,
  }
}

// ---------------------------------------------------------------- Sitzungen aktiv abfragen

export type SitzungsDaten = {
  titel?: string
  zustand?: 'working' | 'blocked' | 'review_ready' | 'done'
  kontext?: number
  modell?: string
  effort?: string
  kosten?: number
  repo?: string
  checkliste?: string
  geaendert?: string
}

const BUCKET: Record<string, SitzungsDaten['zustand']> = {
  WORKING: 'working',
  BLOCKED: 'blocked',
  REVIEW_READY: 'review_ready',
  COMPLETED: 'done',
}

/** Liest die Antwort von get_session einer fremden Sitzung: Zustand, Kontext, Modell, Kosten, Checkliste, Repo. */
export function sitzungLesen(text: string): SitzungsDaten | undefined {
  const start = text.indexOf('{"ccr"')
  if (start < 0) return undefined
  let j: { ccr?: Record<string, unknown> } | undefined
  const ende = text.lastIndexOf('}')
  try {
    j = JSON.parse(text.slice(start, ende + 1)) as { ccr?: Record<string, unknown> }
  } catch {
    return undefined
  }
  const c = j?.ccr
  if (!c) return undefined
  const meta = (c.external_metadata ?? {}) as Record<string, unknown>
  const ctx = (meta.context_usage ?? {}) as { used_tokens?: number; max_tokens?: number }
  const usage = (meta.usage ?? {}) as { cost_usd?: number }
  const status = (meta.status ?? {}) as { text?: string }
  const quellen = ((c.session_context as { sources?: { git_repository?: { url?: string } }[] } | undefined)?.sources ?? [])
  const url = quellen.map(q => q.git_repository?.url).find(Boolean)
  const repo = url?.match(/github\.com\/([^/]+\/[^/.\s]+)/)?.[1]
  const bucket = String(c.status_bucket ?? '').replace('SESSION_STATUS_BUCKET_', '')
  const modell = String(meta.last_served_model ?? meta.model ?? (c.session_context as { model?: string } | undefined)?.model ?? '').replace(/\[.*\]$/, '')
  return {
    titel: typeof c.title === 'string' ? c.title : undefined,
    zustand: BUCKET[bucket],
    kontext: ctx.used_tokens && ctx.max_tokens ? Math.round((ctx.used_tokens / ctx.max_tokens) * 100) : undefined,
    modell: modell || undefined,
    effort:
      typeof meta.effort_level === 'string'
        ? meta.effort_level
        : (c.session_context as { effort_level?: string } | undefined)?.effort_level,
    kosten: typeof usage.cost_usd === 'number' ? usage.cost_usd : undefined,
    repo,
    checkliste: status.text,
    geaendert: typeof c.updated_at === 'string' ? c.updated_at : undefined,
  }
}
