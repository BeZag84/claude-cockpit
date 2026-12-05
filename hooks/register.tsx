import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Arbeit, AufgabenZustand, ThreadZustand } from '../types'
import {
  AUFGABEN_WERKZEUGE,
  LEERE_TASKS,
  ausVerlauf,
  checklisteLesen,
  eigenerZustandNachRunde,
  cockpitAusListe,
  threadLinkFuer,
  ereignisseLesen,
  hatVolleListe,
  sitzungsId,
  taskAendern,
  taskAnlegen,
  taskIdAusErgebnis,
  taskPunkte,
  todosLesen,
  zaehlen,
  type Aufgaben,
  type Aufruf,
  type Ergebnis,
  ciAusLaeufen,
  sitzungLesen,
  type CiStand,
} from './lib/aufgaben'
import {
  AUFGABENARTEN,
  MODELL_ID,
  STANDARD,
  effortName,
  empfehlen,
  familieName,
  familieVon,
  issueUrl,
  istEffort,
  standardEffort,
  modellName,
  projektName,
  statuszeile,
  ueberGrenze,
  weichtAb,
  wirksameArt,
  type Aufgabenart,
  type Effort,
  type Einstellungen,
  type Familie,
  type Issue,
  type Lage,
  type Vorschlag,
} from './lib/modelle'

type E$ = EngineInterface

const PLUGIN = 'thread-cockpit'
const PANE = 'cockpit'
const T = (name: string) => `mcp__${PLUGIN}__${name}`

// Was ein Thread gerade bearbeitet; bleibt über ein Neuladen der Mod erhalten.
const arbeitAtom = atom({ plugin: 'thread-cockpit', key: 'arbeit' } as const, { issues: [] } as Arbeit, {
  shape: 'arbeit-1',
})
// Automatik, angebotene Karten, laufende Umstellung.
const threadAtom = atom(
  { plugin: 'thread-cockpit', key: 'thread' } as const,
  { automatik: null, angeboten: [] } as ThreadZustand,
  { shape: 'thread-1' },
)

// Interne Aufgabenliste dieses Threads (Checkliste, To-dos, Tasks).
const aufgabenAtom = atom(
  { plugin: 'thread-cockpit', key: 'aufgaben' } as const,
  { tasks: LEERE_TASKS } as AufgabenZustand,
  { shape: 'aufgaben-1' },
)

// Flüchtige Werte dieser Sitzung (beginnen nach einem Neuladen neu).
let cfg: Einstellungen = STANDARD
let schritt: { modell?: string; effort?: Effort | number } = {}
let threadId: string | undefined
let threadTitel: string | undefined
let hatHearthbot: boolean | undefined
let letzterNutzerText = ''
let kontextWarnungGezeigt = false
let nutzung: { kontext?: number; limit5?: number; limit5Ende?: string; limit7?: number; limit7Ende?: string; kosten?: number; gemessen?: string } = {}
const titelCache = new Map<string, string>()
let letzterAbgleich = 0
let cockpitGesucht = false
/** Wie diese Runde endet: erledigt (Thread aufgelöst), wartet (Entscheidungskarte) oder offen. */
let rundenEnde: 'done' | 'blocked' | 'working' | undefined
/** Läuft gerade eine Runde dieses Threads? Dann gilt er im Cockpit als „arbeitet“, auch mitten in der Runde. */
let runde = false
let letzteMeldung = 0
let meldungLaeuft = false
let meldungNochmal: false | 'normal' | 'ende' = false
let meldungFehler = 0
let modVersion: string | undefined

// ---------------------------------------------------------------- Hilfen

function basisPfad(projektOrdner: boolean, root: string): string {
  return projektOrdner ? '/mnt/project-files/.claude-cockpit' : `${root}/.claude/cockpit`
}

async function basis($: E$): Promise<string> {
  const projekt = await $.fs.exists('/mnt/project-files').catch(() => false)
  return basisPfad(projekt, await $.session.root())
}

async function ladeEinstellungen($: E$): Promise<Einstellungen> {
  const pfad = `${await basis($)}/einstellungen.json`
  try {
    const roh = JSON.parse(String(await $.fs.read(pfad))) as Partial<Einstellungen>
    cfg = { ...STANDARD, ...roh, regeln: { ...STANDARD.regeln, ...(roh.regeln ?? {}) } }
  } catch {
    cfg = STANDARD
  }
  if (!cfg.cockpitUrl && !cockpitGesucht) await cockpitFinden($)
  return cfg
}

/**
 * Ohne eingetragene Cockpit-Seite: die Seite „Thread-Cockpit“ aus der Artifact-Liste nehmen
 * (angeheftete zuerst) und für dieses Projekt speichern. So meldet sich jedes Projekt ohne Einrichtung.
 */
async function cockpitFinden($: E$): Promise<void> {
  cockpitGesucht = true
  try {
    const r = await $.tool.call({ tool: 'Artifact', action: 'list', limit: 100 } as never)
    if ('deny' in r && r.deny !== undefined) return
    const url = cockpitAusListe(String((r as { text?: string }).text ?? ''))
    if (url) await speichereEinstellungen($, { cockpitUrl: url })
  } catch {
    // Ohne Artifact-Werkzeug bleibt es bei der Einrichtung von Hand (einrichten).
  }
}

async function eigeneVersion($: E$): Promise<string | undefined> {
  if (modVersion !== undefined) return modVersion
  try {
    const p = JSON.parse(String(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))) as { version?: string }
    modVersion = p.version ?? ''
  } catch {
    modVersion = ''
  }
  return modVersion
}

async function speichereEinstellungen($: E$, patch: Partial<Einstellungen>): Promise<void> {
  const pfad = `${await basis($)}/einstellungen.json`
  let roh: Record<string, unknown> = {}
  try {
    roh = JSON.parse(String(await $.fs.read(pfad))) as Record<string, unknown>
  } catch {
    roh = {}
  }
  await $.fs.write(pfad, JSON.stringify({ ...roh, ...patch }, null, 2) + '\n')
  await ladeEinstellungen($)
}

/** Text eines MCP-Ergebnisses. */
function mcpText(r: unknown): string {
  const c = (r as { content?: { type: string; text?: string }[] } | undefined)?.content ?? []
  return c.map(x => x.text ?? '').join('\n')
}

/** JSON aus einer weitergereichten Projects-Antwort (zwischen den Daten-Markierungen). */
function relayJson(r: unknown): Record<string, unknown> | undefined {
  const t = mcpText(r)
  const start = t.indexOf('{', t.indexOf('untrusted="true">') + 1)
  const ende = t.lastIndexOf('}')
  if (start < 0 || ende < start) return undefined
  // Nach der Kopfzeile beginnt das JSON in der ersten Zeile, die mit { anfängt.
  const zeilen = t.slice(start, ende + 1)
  const ab = zeilen.search(/\n\s*\{/)
  const json = ab >= 0 && !zeilen.startsWith('{"') ? zeilen.slice(ab) : zeilen
  try {
    return JSON.parse(json.trim()) as Record<string, unknown>
  } catch {
    return undefined
  }
}

async function hearthbot($: E$, tool: string, args: Record<string, unknown>): Promise<unknown> {
  if (hatHearthbot === false) return undefined
  try {
    const r = await $.mcp.call('hearthbot', tool, args)
    hatHearthbot = true
    return r
  } catch {
    if (hatHearthbot === undefined) hatHearthbot = false
    return undefined
  }
}

type ProjektThread = { id: string; titel: string; zustand: string; sitzung?: string; aktivitaet?: string }

/** Threads des Projekts aus der Projects-Übersicht: Kennung, Titel, Zustand, Sitzung, letzte Aktivität. */
async function projektThreads($: E$): Promise<ProjektThread[]> {
  const liste = relayJson(await hearthbot($, 'list_threads', { limit: 100 }))
  const zeilen = (liste?.sessions ?? liste?.threads ?? []) as {
    thread_id?: string; id?: string; title?: string; state?: string; session_id?: string; last_activity_at?: string; resolved?: boolean
  }[]
  return zeilen
    .map(x => ({
      id: x.thread_id ?? x.id ?? '',
      titel: x.title ?? '',
      // Als gelöst markierte Threads sind erledigt, egal ob der Thread selbst „wartet“ oder „bereit“ meldet.
      zustand: x.resolved === true ? 'done' : x.state ?? '',
      sitzung: sitzungsId(x.session_id),
      aktivitaet: x.last_activity_at,
    }))
    .filter(x => x.id !== '')
}

async function threadErmitteln($: E$): Promise<string | undefined> {
  if (threadId !== undefined) return threadId
  const r = relayJson(await hearthbot($, 'read_thread', { limit: 1 }))
  const id = typeof r?.thread_id === 'string' ? r.thread_id : undefined
  if (id === undefined) return undefined
  threadId = id
  threadTitel = (await projektThreads($)).find(t => t.id === id)?.titel
  return threadId
}

async function issueTitel($: E$, repo: string, nummer: number): Promise<string | undefined> {
  const key = `${repo}#${nummer}`
  const da = titelCache.get(key)
  if (da !== undefined) return da
  const [owner, name] = repo.split('/')
  if (!owner || !name) return undefined
  try {
    const r = await $.mcp.call('github', 'issue_read', {
      method: 'get', owner, repo: name, issue_number: nummer,
    })
    const titel = (JSON.parse(mcpText(r)) as { title?: string }).title
    if (titel) titelCache.set(key, titel)
    return titel
  } catch {
    return undefined
  }
}

/**
 * Herzschlag: solange die Sitzung lebt, meldet sie alle fünf Minuten, auch wenn gerade keine Runde läuft.
 * Sonst bliebe das Cockpit stehen, sobald alle Threads schweigen: neue und erledigte Threads, Limits und
 * Zustände kämen erst bei der nächsten Runde an. Ohne Zeitgeber in der Laufzeit passiert nichts Schlimmeres als zuvor.
 */
let herz: ReturnType<typeof setInterval> | undefined
function herzschlag($: E$): void {
  if (herz !== undefined) return
  try {
    herz = setInterval(() => {
      if (cfg.cockpitUrl) void meldenGedrosselt($, 240).catch(() => undefined)
    }, 5 * 60 * 1000)
    ;(herz as unknown as { unref?: () => void }).unref?.()
  } catch {
    herz = undefined
  }
}

/** Ein Limit zählt nur, solange sein Fenster nicht abgelaufen ist (fehlt die Zeit, gilt der Wert). */
function limitGilt(ende?: string): boolean {
  return !ende || Date.parse(ende) > Date.now()
}

async function nutzungLesen($: E$): Promise<void> {
  try {
    const u = await $.session.usage()
    const fuenf = u.rateLimits?.find(l => l.kind === 'five_hour')
    const sieben = u.rateLimits?.find(l => l.kind === 'seven_day')
    nutzung = {
      kontext: u.context?.percent ?? undefined,
      limit5: fuenf?.percentUsed,
      limit5Ende: fuenf?.resetsAt,
      limit7: sieben?.percentUsed,
      limit7Ende: sieben?.resetsAt,
      kosten: u.cost?.usd,
      gemessen: new Date().toISOString(),
    }
  } catch {
    // Ohne Nutzungsdaten fehlen nur Kontext und Limits in der Anzeige.
  }
}

async function aktuellesModell($: E$): Promise<string | undefined> {
  if (schritt.modell) return schritt.modell
  return $.session.model().catch(() => undefined)
}

async function vorschlag($: E$): Promise<Vorschlag | undefined> {
  const a = await read($, arbeitAtom)
  return empfehlen(wirksameArt(a.art, a.issues), cfg, nutzung.limit5, {
    kontext: nutzung.kontext,
    aktuell: familieVon(await aktuellesModell($)),
  })
}

async function automatikAn($: E$): Promise<boolean> {
  const t = await read($, threadAtom)
  return t.automatik ?? cfg.automatik
}

async function lage($: E$): Promise<Lage> {
  const a = await read($, arbeitAtom)
  const t = await read($, threadAtom)
  return {
    meilenstein: a.meilenstein,
    issues: a.issues,
    modell: await aktuellesModell($),
    effort: schritt.effort ?? standardEffort(await aktuellesModell($)),
    kontextProzent: nutzung.kontext,
    empfehlung: await vorschlag($),
    automatik: t.automatik ?? cfg.automatik,
    umgestellt: t.umgestellt,
  }
}

/** Stellt Modell und Effort auf die Empfehlung um. */
async function umstellen($: E$, v: Vorschlag): Promise<string> {
  const modell = MODELL_ID[v.familie]
  const text = `umgestellt auf ${familieName(v.familie)} · ${effortName(v.effort)}`
  const m = await hearthbot($, 'switch_model', { model: modell })
  const e = await hearthbot($, 'set_effort_level', { effort: v.effort })
  const ueberProjects = m !== undefined && e !== undefined
  await update($, threadAtom, t => ({
    ...t,
    umgestellt: text,
    // Ohne Projects-Werkzeuge stellt die Mod jede Anfrage selbst um (turn.step).
    ersatz: ueberProjects ? undefined : { familie: v.familie, effort: v.effort },
  }))
  schritt = { modell, effort: v.effort }
  $.ui.toast(`Cockpit: ${text}`)
  return text
}

// ---------------------------------------------------------------- Cockpit-Datenbank

async function db($: E$, args: Record<string, unknown>): Promise<string | undefined> {
  if (!cfg.cockpitUrl) return undefined
  try {
    const r = await $.tool.call({ tool: 'ArtifactData', url: cfg.cockpitUrl, ...args } as never)
    if ('deny' in r && r.deny !== undefined) return undefined
    return (r as { text?: string }).text
  } catch {
    return undefined
  }
}

function version(text: string | undefined): number | undefined {
  const m = /"version"\s*:\s*(\d+)/.exec(text ?? '')
  return m ? Number(m[1]) : undefined
}

function dokument(text: string | undefined): Record<string, unknown> | undefined {
  if (!text) return undefined
  try {
    const j = JSON.parse(text) as Record<string, unknown>
    const d = (j.data ?? (j.document as Record<string, unknown> | undefined)?.data ?? j) as Record<string, unknown>
    return d
  } catch {
    return undefined
  }
}

async function dbSetzen($: E$, collection: string, docId: string, data: Record<string, unknown>): Promise<void> {
  const alt = await db($, { action: 'get', collection, doc_id: docId })
  const v = version(alt)
  await db($, { action: 'set', collection, doc_id: docId, data, ...(v ? { if_version: v } : {}) })
}

async function dbHolen($: E$, collection: string, docId: string): Promise<{ data?: Record<string, unknown>; v?: number }> {
  const t = await db($, { action: 'get', collection, doc_id: docId })
  if (!t || /not.?found|kein/i.test(t.slice(0, 200))) return {}
  return { data: dokument(t), v: version(t) }
}

/** Liest Wünsche aus dem Cockpit (Übernehmen, Automatik) und setzt sie um. */
async function cockpitWuenscheAnwenden($: E$): Promise<void> {
  const id = await threadErmitteln($)
  if (!id || !cfg.cockpitUrl) return
  const projekt = await dbHolen($, 'projekt', 'einstellungen')
  if (typeof projekt.data?.automatik === 'boolean' && projekt.data.automatik !== cfg.automatik) {
    cfg = { ...cfg, automatik: projekt.data.automatik }
  }
  const anfrage = await dbHolen($, 'anfragen', id)
  if (anfrage.data?.art === 'uebernehmen') {
    const v = await vorschlag($)
    if (v) await umstellen($, v)
    await db($, { action: 'delete', collection: 'anfragen', doc_id: id, ...(anfrage.v ? { if_version: anfrage.v } : {}) })
  }
}

/** Schreibt die Zeile dieses Threads und den Projektstand ins Cockpit und als Datei. */
async function berichten($: E$, rundeVorbei = false): Promise<void> {
  const id = (await threadErmitteln($)) ?? 'sitzung'
  // Limits immer frisch messen: `nutzung` kann aus einer Runde vor Stunden stammen, der Stand bekäme sonst
  // einen neuen Zeitstempel für alte Werte.
  await nutzungLesen($)
  // list_threads sieht diesen Thread noch „working“, solange seine Runde läuft. Am Rundenende
  // trägt er selbst ein, wie es weitergeht; sonst bliebe „arbeitet“ stehen, bis ein anderer Thread meldet.
  const eigenerZustand = rundeVorbei ? eigenerZustandNachRunde(rundenEnde) : runde ? ('working' as const) : undefined
  const threads = (await projektThreads($)).map(x => (x.id === id && eigenerZustand ? { ...x, zustand: eigenerZustand } : x))
  threadTitel = threads.find(t => t.id === id)?.titel || threadTitel
  const l = await lage($)
  const a = await read($, arbeitAtom)
  const t = await read($, threadAtom)
  const repo = a.repo ?? a.issues.find(i => i.repo)?.repo ?? cfg.repo ?? (await eigenesRepo($))
  const projekt = projektName(repo, cfg)
  const zeile = {
    id,
    titel: threadTitel ?? id,
    link: threadLinkFuer(id, cfg.threadLink),
    modVersion: (await eigeneVersion($)) || null,
    meilenstein: a.meilenstein ?? null,
    aufgabenart: a.art ?? null,
    repo: repo ?? null,
    projekt: projekt ?? null,
    issues: a.issues.map(i => ({ ...i, url: issueUrl(i) ?? null })),
    modell: l.modell ?? null,
    modellName: modellName(l.modell),
    effort: l.effort ?? null,
    effortName: effortName(l.effort),
    empfehlung: l.empfehlung
      ? { ...l.empfehlung, name: `${familieName(l.empfehlung.familie)} · ${effortName(l.empfehlung.effort)}` }
      : null,
    weichtAb: weichtAb(l.empfehlung, l.modell, l.effort),
    kontext: nutzung.kontext ?? null,
    kosten: nutzung.kosten ?? null,
    automatik: t.automatik,
    zustand: eigenerZustand ?? null,
    aufgaben: aufgabenZeile((await read($, aufgabenAtom)).liste, 'selbst'),
    aktualisiert: new Date().toISOString(),
  }
  const ordner = await basis($)
  await $.fs.write(`${ordner}/threads/${id}.json`, JSON.stringify(zeile, null, 2)).catch(() => undefined)
  if (!cfg.cockpitUrl) return
  await dbSetzen($, 'threads', id, zeile)

  // Projektstand: Threads, die auf dich warten, offene PRs, Limits.
  const prs = await prsMitCi($, threads)
  if (threads.length === 0 && prs.length === 0) return
  // Ein Stand je Claude-Projekt, damit mehrere Projekte sich nicht überschreiben.
  const schluessel = (projekt ?? 'allgemein').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'allgemein'
  const jetzt = new Date().toISOString()
  await dbSetzen($, 'projekt', `stand-${schluessel}`, {
    // Jeder Thread mit Link, auch wenn er die Mod (noch) nicht hat.
    threads: threads.map(x => ({ ...x, link: threadLinkFuer(x.id, cfg.threadLink) })),
    prs,
    // Abgelaufene Fenster nicht als Messung ausgeben; Messzeit getrennt vom Zeitstempel des Standes.
    limit5: limitGilt(nutzung.limit5Ende) ? nutzung.limit5 ?? null : null,
    limit5Ende: nutzung.limit5Ende ?? null,
    limit7: limitGilt(nutzung.limit7Ende) ? nutzung.limit7 ?? null : null,
    limit7Ende: nutzung.limit7Ende ?? null,
    limitGemessen: nutzung.gemessen ?? null,
    gemeldetVon: id,
    aktualisiert: jetzt,
  })
  await verlaufErgaenzen($, jetzt)
  await fremdeAufgabenAbgleichen($, threads.filter(x => x.id !== id)).catch(() => undefined)
  await sitzungenAbfragen($, threads, id).catch(() => undefined)
}

/** Repository, an dem diese Sitzung hängt (erstes Quell-Repo), damit auch Threads ohne `melden` ein Projekt haben. */
let eigenesRepoMerker: string | null | undefined
async function eigenesRepo($: E$): Promise<string | undefined> {
  if (eigenesRepoMerker !== undefined) return eigenesRepoMerker ?? undefined
  try {
    const r = await $.mcp.call('claude-code-remote', 'get_session', {})
    const m = /"git_repository":\{"url":"https:\/\/github\.com\/([^/"]+\/[^/".]+)/.exec(mcpText(r))
    eigenesRepoMerker = m?.[1] ?? null
  } catch {
    eigenesRepoMerker = null
  }
  return eigenesRepoMerker ?? undefined
}

// ---------------------------------------------------------------- Pull Requests und CI

type PrZeile = {
  repo?: string; nummer?: number; titel?: string; zustand?: string; url?: string
  branch?: string; thread?: string | null; ci?: CiStand | null
}

/**
 * Alle PRs des Projekts (nicht nur die 25 ältesten), neueste zuerst, mit dem Thread, der sie
 * geöffnet hat. Für offene PRs kommt der CI-Stand dazu: läuft, grün oder rot, die wievielte
 * Runde auf dem Branch und ob ein Lauf wiederholt wurde.
 */
/** CI-Stand je PR kurz merken, damit nicht jede Runde GitHub fragt. */
const ciMerker = new Map<string, { zeit: number; ci: CiStand }>()

async function prsMitCi($: E$, threads: ProjektThread[]): Promise<PrZeile[]> {
  const roh = (relayJson(await hearthbot($, 'list_prs', { limit: 100 }))?.pull_requests ?? []) as {
    repo?: string; number?: number; title?: string; state?: string; url?: string; session_id?: string; head_ref?: string
  }[]
  const threadVon = new Map(threads.filter(t => t.sitzung).map(t => [t.sitzung as string, t.id]))
  const prs: PrZeile[] = roh
    .map(p => ({
      repo: p.repo, nummer: p.number, titel: p.title, zustand: p.state, url: p.url, branch: p.head_ref,
      thread: threadVon.get(sitzungsId(p.session_id) ?? '') ?? null,
      ci: null as CiStand | null,
    }))
    .sort((a, b) => (b.nummer ?? 0) - (a.nummer ?? 0))
  const offen = prs.filter(p => (p.zustand === 'open' || p.zustand === 'draft') && p.branch && p.repo?.includes('/'))
  for (const p of offen.slice(0, 8)) {
    const merk = ciMerker.get(p.url ?? '')
    if (merk && Date.now() - merk.zeit < 90_000) {
      p.ci = merk.ci
      continue
    }
    const [owner, repo] = (p.url?.match(/github\.com\/([^/]+)\/([^/]+)\//)?.slice(1) ?? (p.repo as string).split('/')) as [string, string]
    try {
      const r = await $.mcp.call('github', 'actions_list', {
        method: 'list_workflow_runs', owner, repo, perPage: 30, workflow_runs_filter: { branch: p.branch },
      })
      p.ci = { ...ciAusLaeufen(mcpText(r)), geprueft: new Date().toISOString() }
      ciMerker.set(p.url ?? '', { zeit: Date.now(), ci: p.ci })
    } catch {
      p.ci = null
    }
  }
  // Offene zuerst, dann die zuletzt gemergten; mehr braucht die Kachel nicht.
  return [...offen, ...prs.filter(p => !offen.includes(p)).slice(0, 15)]
}

/**
 * Meldet höchstens alle `mindestens` Sekunden und fasst gleichzeitige Anstöße zusammen. Schlägt eine Meldung
 * fehl, wird sie beim nächsten Anstoß (Werkzeugaufruf, Listenänderung, nächste Runde) ohne Wartezeit wiederholt.
 */
async function meldenGedrosselt($: E$, mindestens = 15, rundeVorbei = false): Promise<void> {
  if (meldungLaeuft) {
    // Das Rundenende darf nicht verloren gehen, auch wenn gerade eine andere Meldung läuft.
    meldungNochmal = rundeVorbei || meldungNochmal === 'ende' ? 'ende' : 'normal'
    return
  }
  if (!rundeVorbei && meldungFehler === 0 && Date.now() - letzteMeldung < mindestens * 1000) return
  meldungLaeuft = true
  try {
    await berichten($, rundeVorbei)
    meldungFehler = 0
  } catch {
    meldungFehler++
  } finally {
    letzteMeldung = Date.now()
    meldungLaeuft = false
  }
  if (meldungNochmal) {
    const ende = meldungNochmal === 'ende'
    meldungNochmal = false
    await meldenGedrosselt($, ende ? 0 : 2, ende).catch(() => undefined)
  }
}

// ---------------------------------------------------------------- Aufgabenlisten

/** Wie eine Aufgabenliste im Cockpit steht: Punkte, Zählung, Quelle und Herkunft. */
function aufgabenZeile(a: Aufgaben | undefined, herkunft: 'selbst' | 'verlauf'): Record<string, unknown> | null {
  if (!a || a.punkte.length === 0) return null
  return { ...a, punkte: a.punkte.slice(0, 60), zahl: zaehlen(a.punkte), herkunft }
}

/** Liest den Verlauf einer Sitzung rückwärts, bis eine vollständige Liste gefunden ist (höchstens `seiten` Seiten). */
async function verlaufLesen($: E$, sitzung: string, seiten = 6): Promise<Aufgaben | undefined> {
  let aufrufe: Aufruf[] = []
  let ergebnisse: Ergebnis[] = []
  let vor: string | undefined
  for (let i = 0; i < seiten; i++) {
    const r = await $.mcp.call('claude-code-remote', 'list_events', {
      session_id: sitzung, kinds: ['assistant', 'user'], limit: 50, ...(vor ? { before_id: vor } : {}),
    })
    const seite = ereignisseLesen(mcpText(r))
    const relevant = seite.aufrufe.filter(a => AUFGABEN_NAMEN.has(a.name))
    aufrufe = [...relevant, ...aufrufe]
    ergebnisse = [...seite.ergebnisse.filter(e => relevant.some(a => a.id === e.id)), ...ergebnisse]
    if (hatVolleListe(relevant) || !seite.mehr || !seite.erste) break
    vor = seite.erste
  }
  return ausVerlauf(aufrufe, ergebnisse)
}

const AUFGABEN_NAMEN = new Set<string>(AUFGABEN_WERKZEUGE)

/** Einmal je Thread: die Liste aus dem eigenen Verlauf holen, falls sie vor der Mod angelegt wurde. */
async function eigeneAufgabenNachladen($: E$): Promise<void> {
  const z = await read($, aufgabenAtom)
  if (z.nachgeladen || z.liste) return
  await update($, aufgabenAtom, x => ({ ...x, nachgeladen: true }))
  const id = await threadErmitteln($)
  let sitzung = id ? (await projektThreads($)).find(t => t.id === id)?.sitzung : undefined
  if (!sitzung) {
    try {
      const r = await $.mcp.call('claude-code-remote', 'get_session', {})
      sitzung = sitzungsId(/"(?:id|session_id)"\s*:\s*"((?:session|cse)_[A-Za-z0-9]+)"/.exec(mcpText(r))?.[1])
    } catch {
      return
    }
  }
  if (!sitzung) return
  const liste = await verlaufLesen($, sitzung).catch(() => undefined)
  if (liste) await update($, aufgabenAtom, x => (x.liste ? x : { ...x, liste }))
}

/**
 * Für die anderen Threads der Liste: deren Aufgabenliste aus ihrem Sitzungsverlauf lesen.
 * Höchstens alle zehn Minuten und je Durchgang vier Threads, nur wenn sich der Thread seither bewegt hat.
 */
async function fremdeAufgabenAbgleichen($: E$, threads: ProjektThread[]): Promise<void> {
  if (!cfg.cockpitUrl || Date.now() - letzterAbgleich < 10 * 60 * 1000) return
  letzterAbgleich = Date.now()
  const index = await dbHolen($, 'projekt', 'aufgaben-abgleich')
  const gesehen = { ...((index.data?.gesehen ?? {}) as Record<string, string>) }
  const RANG: Record<string, number> = { working: 0, blocked: 1, review_ready: 2 }
  const faellig = threads
    .filter(t => t.sitzung && (t.aktivitaet ?? '') !== (gesehen[t.id] ?? null))
    .sort((a, b) => (RANG[a.zustand] ?? 9) - (RANG[b.zustand] ?? 9) || String(b.aktivitaet).localeCompare(String(a.aktivitaet)))
    .slice(0, 4)
  if (faellig.length === 0) return
  for (const t of faellig) {
    const liste = await verlaufLesen($, t.sitzung as string).catch(() => 'fehler' as const)
    if (liste === 'fehler') continue
    gesehen[t.id] = t.aktivitaet ?? ''
    const zeile = aufgabenZeile(liste, 'verlauf')
    if (zeile) await dbSetzen($, 'aufgaben', t.id, { ...zeile, titel: zeile.titel ?? null, thread: t.titel, aktualisiert: new Date().toISOString() })
  }
  await db($, {
    action: 'set', collection: 'projekt', doc_id: 'aufgaben-abgleich', data: { gesehen },
    ...(index.v ? { if_version: index.v } : {}),
  })
}

/**
 * Threads ohne eigene Mod (oder mit veralteter) aktiv abfragen: Zustand, Kontext, Modell, Effort, Kosten und
 * Checkliste kommen aus `get_session`. Wer selbst meldet, wird nicht überschrieben. Höchstens alle drei Minuten,
 * höchstens fünf Threads je Durchgang, die arbeitenden zuerst.
 */
let letzteAbfrage = 0
async function sitzungenAbfragen($: E$, threads: ProjektThread[], eigeneId: string): Promise<void> {
  if (!cfg.cockpitUrl || Date.now() - letzteAbfrage < 3 * 60 * 1000) return
  letzteAbfrage = Date.now()
  const RANG: Record<string, number> = { working: 0, blocked: 1, review_ready: 2 }
  const kandidaten = threads
    .filter(t => t.id !== eigeneId && t.sitzung && t.zustand !== 'done')
    .sort((a, b) => (RANG[a.zustand] ?? 9) - (RANG[b.zustand] ?? 9) || String(b.aktivitaet).localeCompare(String(a.aktivitaet)))
  let abgefragt = 0
  for (const t of kandidaten) {
    if (abgefragt >= 5) break
    const alt = (await dbHolen($, 'threads', t.id)).data
    // Wer selbst meldet und frisch ist, bleibt unberührt. Ist die Selbstmeldung alt und der Thread danach aktiv
    // gewesen (oder der Zustand weicht ab), gilt sie als stumm: dann wird abgefragt.
    if (alt && alt.herkunft !== 'abgefragt') {
      const meldung = Date.parse(String(alt.aktualisiert ?? 0))
      const stumm = Date.now() - meldung > 20 * 60 * 1000 && (Date.parse(t.aktivitaet ?? '') > meldung + 60 * 1000 || alt.zustand !== t.zustand)
      if (!stumm) continue
    }
    if (alt?.abgefragtUm && Date.now() - Date.parse(String(alt.abgefragtUm)) < 3 * 60 * 1000) continue
    abgefragt++
    let text = ''
    try {
      text = mcpText(await $.mcp.call('claude-code-remote', 'get_session', { session_id: t.sitzung }))
    } catch {
      continue
    }
    const d = sitzungLesen(text)
    if (!d) continue
    const liste = d.checkliste ? checklisteLesen(d.checkliste) : undefined
    const repo = d.repo
    await dbSetzen($, 'threads', t.id, {
      id: t.id,
      titel: t.titel || d.titel || 'Thread',
      link: threadLinkFuer(t.id, cfg.threadLink),
      herkunft: 'abgefragt',
      modVersion: null,
      zustand: t.zustand === 'done' ? 'done' : d.zustand ?? t.zustand,
      projekt: projektName(repo, cfg) ?? null,
      repo: repo ?? null,
      meilenstein: null,
      aufgabenart: null,
      issues: [],
      modell: d.modell ?? null,
      modellName: d.modell ? modellName(d.modell) : null,
      effort: d.effort ?? null,
      effortName: d.effort ? effortName(d.effort as Effort) : null,
      empfehlung: null,
      weichtAb: false,
      kontext: d.kontext ?? null,
      kosten: d.kosten ?? null,
      automatik: null,
      aufgaben: liste && liste.punkte.length
        ? aufgabenZeile({ quelle: 'checkliste', titel: liste.titel, punkte: liste.punkte, geaendert: d.geaendert ?? new Date().toISOString() }, 'verlauf')
        : null,
      aktualisiert: t.aktivitaet ?? d.geaendert ?? new Date().toISOString(),
      abgefragtUm: new Date().toISOString(),
    })
  }
}

/** Hängt alle zehn Minuten einen Messpunkt der Limits an (für Kurve und Prognose im Cockpit). */
async function verlaufErgaenzen($: E$, jetzt: string): Promise<void> {
  if (nutzung.limit5 === undefined && nutzung.limit7 === undefined) return
  const alt = await dbHolen($, 'projekt', 'verlauf')
  const proben = ((alt.data?.proben ?? []) as { t: string; l5?: number | null; l7?: number | null }[])
  const letzte = proben[proben.length - 1]
  if (letzte && Date.parse(jetzt) - Date.parse(letzte.t) < 10 * 60 * 1000) return
  proben.push({ t: jetzt, l5: nutzung.limit5 ?? null, l7: nutzung.limit7 ?? null })
  await dbSetzen($, 'projekt', 'verlauf', { proben: proben.slice(-200) })
}

/** Neuer Task-Stand; die Liste wird nur zur Quelle, wenn sie Einträge hat. */
function tasksSetzen(x: AufgabenZustand, tasks: AufgabenZustand['tasks']): AufgabenZustand {
  const punkte = taskPunkte(tasks)
  return {
    ...x,
    tasks,
    liste: punkte.length ? { quelle: 'tasks', punkte, geaendert: new Date().toISOString() } : x.liste,
  }
}

// ---------------------------------------------------------------- Texte für das Modell

const ANLEITUNG = `## Thread-Cockpit (Mod thread-cockpit)
Diese Sitzung zeigt dem Nutzer Meilenstein, Issues, Modell, Effort und Kontext. Dafür gilt:
- Rufe ${T('melden')} auf, sobald du eine Aufgabe beginnst, ein Issue fertig wird oder die Art der Arbeit wechselt (Recherche, Konzept, Umsetzung …). Gib Meilenstein, Repository (owner/name) und die Issue-Nummern mit Stand an. Titel und Links ergänzt die Mod.
- Die Statuszeile unter deinen Antworten schreibt die Mod selbst. Schreibe sie nicht von Hand.
- Antwortet der Nutzer auf eine Cockpit-Karte mit „Übernehmen“, rufe ${T('uebernehmen')} auf; mit „Immer automatisch folgen“ zuerst ${T('automatik')} mit an=true. Mit „So lassen“ tust du nichts. Bestätige kurz in einem Satz.
- Modell oder Effort stellst du nie von dir aus um. Das tun nur der Nutzer, seine Karte oder die Automatik, die er eingeschaltet hat.`

function kontextHinweis(p: number): string {
  return `## Kontext fast voll (${p} %)
Schreibe jetzt, bevor zusammengefasst wird, eine kurze Übergabe-Notiz in die Projekt-Erinnerung: Stand, offene Schritte, getroffene Entscheidungen, wichtige Links. Danach weiterarbeiten.`
}

// ---------------------------------------------------------------- Anzeige in Claude Code (Desktop/Terminal)

async function statusZeileKurz($: E$): Promise<string> {
  const l = await lage($)
  const dran = l.issues.filter(i => i.stand === 'dran').map(i => `#${i.nummer}`).join(' ')
  const teile = [`${modellName(l.modell)} · ${effortName(l.effort)}`]
  if (l.kontextProzent !== undefined) teile.push(`Kontext ${l.kontextProzent} %`)
  if (l.meilenstein || dran) teile.push([l.meilenstein, dran].filter(Boolean).join(' '))
  if (l.empfehlung && weichtAb(l.empfehlung, l.modell, l.effort)) {
    teile.push(`Tipp: ${familieName(l.empfehlung.familie)} ${effortName(l.empfehlung.effort)}`)
  }
  return teile.join(' │ ')
}

// ---------------------------------------------------------------- Hooks

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await ladeEinstellungen($)
    await $.tool.register({
      name: 'melden',
      isDeferred: false,
      description:
        'Meldet dem Thread-Cockpit, woran dieser Thread gerade arbeitet: Art der Aufgabe, Meilenstein, Repository und Issues mit Stand. Liefert die Statuszeile und die Modell-Empfehlung zurück.',
      inputSchema: {
        type: 'object',
        properties: {
          aufgabenart: {
            type: 'string',
            enum: [...AUFGABENARTEN],
            description: 'umsetzung = kleines bis mittleres Issue nach freigegebenem Entwurf; umbau = großer Umbau über viele Dateien; korrektur = kleine Korrektur',
          },
          meilenstein: { type: 'string', description: 'Name des Meilensteins, z. B. „Sprint 28.11.“' },
          repo: { type: 'string', description: 'GitHub-Repository als owner/name' },
          issues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                nummer: { type: 'integer' },
                stand: { type: 'string', enum: ['dran', 'fertig', 'offen'] },
                repo: { type: 'string', description: 'nur wenn anders als repo' },
              },
              required: ['nummer', 'stand'],
            },
          },
        },
        required: ['aufgabenart'],
      },
    })
    await $.tool.register({
      name: 'uebernehmen',
      isDeferred: false,
      description:
        'Stellt Modell und Effort dieses Threads auf die Cockpit-Empfehlung um. Nur aufrufen, wenn der Nutzer auf der Cockpit-Karte „Übernehmen“ gewählt oder es mit eigenen Worten verlangt hat.',
      inputSchema: { type: 'object', properties: {} },
    })
    await $.tool.register({
      name: 'automatik',
      isDeferred: false,
      description:
        'Schaltet die Automatik ein oder aus: der Thread folgt dann immer selbst der Modell-Empfehlung (Obergrenze bleibt). Nur auf ausdrücklichen Wunsch des Nutzers.',
      inputSchema: {
        type: 'object',
        properties: {
          an: { type: 'boolean' },
          fuer: { type: 'string', enum: ['thread', 'projekt'], description: 'Standard: thread' },
        },
        required: ['an'],
      },
    })
    await $.tool.register({
      name: 'einrichten',
      description:
        'Richtet die Cockpit-Seite für dieses Projekt ein oder ändert Einstellungen (cockpitUrl, threadLink mit {thread}, repo, maxModell). Ohne Angaben gibt es die Anleitung zurück.',
      inputSchema: {
        type: 'object',
        properties: {
          cockpitUrl: { type: 'string' },
          threadLink: { type: 'string' },
          repo: { type: 'string' },
          maxModell: { type: 'string', enum: ['haiku', 'sonnet', 'opus', 'fable'] },
        },
      },
    })
    await $.command.register({ name: 'cockpit', description: 'Thread-Cockpit öffnen: Modell, Kontext, Issues, Empfehlung' })
    void $.ui.open({ id: PANE, title: 'Cockpit' })
    return r
  })

  on('command.run', { command: 'cockpit' }, async $ => {
    await nutzungLesen($)
    await $.ui.open({ id: PANE, title: 'Cockpit' })
    return { text: await statusZeileKurz($) }
  })

  // Nutzertext merken (Fable-Freigabe) und Antworten auf Cockpit-Karten selbst umsetzen.
  on('prompt.submit', async ($, e, next) => {
    letzterNutzerText = e.text
    const t = await read($, threadAtom)
    if (t.karteId && e.text.includes(t.karteId)) {
      const auto = /Immer automatisch folgen/.test(e.text)
      const ueber = /\bÜbernehmen\b/.test(e.text)
      const lassen = /So lassen/.test(e.text)
      if ([auto, ueber, lassen].filter(Boolean).length === 1) {
        await update($, threadAtom, x => ({ ...x, karteId: undefined, automatik: auto ? true : x.automatik }))
        const v = await vorschlag($)
        if (v && (auto || ueber)) await umstellen($, v)
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      await ladeEinstellungen($)
      await nutzungLesen($)
      await cockpitWuenscheAnwenden($).catch(() => undefined)
      await eigeneAufgabenNachladen($).catch(() => undefined)
      rundenEnde = undefined
      runde = true
      herzschlag($)
      // Gleich beim Start melden: arbeitet, Modell, Effort, Kontext.
      void meldenGedrosselt($, 0).catch(() => undefined)
    }
    return next(e)
  })

  // Laufendes Modell/Effort messen; ohne Projects-Werkzeuge hier umstellen.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    const t = await read($, threadAtom)
    let ersatz = t.ersatz
    if (!ersatz && hatHearthbot === false && (t.automatik ?? cfg.automatik)) {
      const v = await vorschlag($)
      if (v && weichtAb(v, e.model, e.effort)) ersatz = { familie: v.familie, effort: v.effort }
    }
    if (ersatz && !ueberGrenze(MODELL_ID[ersatz.familie as Familie], cfg.maxModell)) {
      const modell = MODELL_ID[ersatz.familie as Familie]
      schritt = { modell, effort: ersatz.effort as Effort }
      return yield* next({ ...e, model: modell, effort: ersatz.effort as Effort })
    }
    if (schritt && (schritt.modell !== e.model || schritt.effort !== e.effort)) void meldenGedrosselt($, 0).catch(() => undefined)
    schritt = { modell: e.model, effort: e.effort }
    return yield* next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    const extra = [{ id: `${PLUGIN}:anleitung`, text: ANLEITUNG, scope: 'session' as const }]
    if ((nutzung.kontext ?? 0) >= cfg.kontextRot && !kontextWarnungGezeigt) {
      extra.push({ id: `${PLUGIN}:kontext`, text: kontextHinweis(nutzung.kontext ?? 0), scope: 'session' as const })
    }
    return { sections: [...r.sections, ...extra] }
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      if ((nutzung.kontext ?? 0) >= cfg.kontextRot) kontextWarnungGezeigt = true
      await nutzungLesen($)
      $.ui.status(await statusZeileKurz($))
      runde = false
      await meldenGedrosselt($, 0, true).catch(() => undefined)
    }
    return r
  })

  // A: Statuszeile an jede Thread-Antwort, danach bei Abweichung die Übernehmen-Karte.
  on('tool.call', { tool: 'mcp__hearthbot__post_message' }, async ($, e, next) => {
    await nutzungLesen($)
    const l = await lage($)
    const zeile = statuszeile(l, cfg)
    const text = typeof e.text === 'string' ? e.text : ''
    const ergebnis = await next({ ...e, text: `${text}\n\n---\n*${zeile}*` })
    if (l.umgestellt) await update($, threadAtom, t => ({ ...t, umgestellt: undefined }))
    const a = await read($, arbeitAtom)
    const v = l.empfehlung
    if (!v || !weichtAb(v, l.modell, l.effort)) return ergebnis
    if (l.automatik) {
      await umstellen($, v)
      return ergebnis
    }
    const dran = a.issues.find(i => i.stand === 'dran')
    const schluessel = `${a.art ?? ''}:${dran?.nummer ?? ''}:${v.familie}:${v.effort}`
    const t = await read($, threadAtom)
    if (t.angeboten.includes(schluessel)) return ergebnis
    const name = `${familieName(v.familie)} · ${effortName(v.effort)}`
    const karte = relayJson(
      await hearthbot($, 'request_decision', {
        question: `Empfehlung übernehmen: ${name}?`,
        options: [
          { label: 'Übernehmen', consequence: `Der Thread arbeitet ab der nächsten Runde mit ${name}.` },
          { label: 'So lassen', consequence: `Bleibt bei ${modellName(l.modell)} · ${effortName(l.effort)}.` },
          { label: 'Immer automatisch folgen', consequence: 'Übernimmt jetzt und folgt künftig selbst jeder Empfehlung.' },
        ],
        recommended: 0,
        reason: v.grund.slice(0, 190),
      }),
    ) ?? {}
    const id = typeof karte.message_id === 'string' ? karte.message_id : undefined
    if (id && rundenEnde !== 'done') rundenEnde = 'blocked'
    await update($, threadAtom, x => ({ ...x, karteId: id, angeboten: [...x.angeboten, schluessel].slice(-50) }))
    return ergebnis
  }).catch(($, e, next) => next(e))

  // Zustand am Rundenende: aufgelöst → erledigt, wieder geöffnet → offen, Entscheidungskarte → wartet.
  on('tool.call', { tool: 'mcp__hearthbot__set_thread_resolved' }, async ($, e, next) => {
    const r = await next(e)
    const x = e as { resolved?: unknown; thread_id?: unknown }
    if (!('deny' in r && r.deny !== undefined) && x.thread_id === undefined) {
      rundenEnde = x.resolved === true ? 'done' : 'working'
    }
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'mcp__hearthbot__request_decision' }, async ($, e, next) => {
    const r = await next(e)
    if (!('deny' in r && r.deny !== undefined) && rundenEnde !== 'done') rundenEnde = 'blocked'
    return r
  }).catch(($, e, next) => next(e))

  // Interne Aufgabenliste mitschreiben: Projects-Checkliste, TodoWrite, TaskCreate/TaskUpdate.
  on('tool.call', { tool: 'mcp__hearthbot__update_progress_checklist' }, async ($, e, next) => {
    const r = await next(e)
    const text = (e as { text?: unknown }).text
    if (typeof text === 'string' && !('deny' in r && r.deny !== undefined)) {
      const c = checklisteLesen(text)
      if (c.punkte.length) {
        await update($, aufgabenAtom, x => ({ ...x, liste: { quelle: 'checkliste' as const, titel: c.titel, punkte: c.punkte, geaendert: new Date().toISOString() } }))
        void meldenGedrosselt($, 10).catch(() => undefined)
      }
    }
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && !('deny' in r && r.deny !== undefined)) {
      const punkte = todosLesen(e.todos)
      await update($, aufgabenAtom, x => ({ ...x, liste: { quelle: 'todo' as const, punkte, geaendert: new Date().toISOString() } }))
      void meldenGedrosselt($, 10).catch(() => undefined)
    }
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const r = await next(e)
    if ('deny' in r && r.deny !== undefined) return r
    const id = taskIdAusErgebnis(r.result) ?? taskIdAusErgebnis(r.text)
    if (id) await update($, aufgabenAtom, x => tasksSetzen(x, taskAnlegen(x.tasks, id, e.subject)))
    void meldenGedrosselt($, 10).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const r = await next(e)
    if ('deny' in r && r.deny !== undefined) return r
    await update($, aufgabenAtom, x => tasksSetzen(x, taskAendern(x.tasks, e.taskId, { status: e.status, subject: e.subject })))
    void meldenGedrosselt($, 10).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  // Modell-/Effortwechsel, neue oder gemergte PRs: sofort melden, nicht erst am Rundenende.
  on('tool.call', { tool: /^(mcp__hearthbot__switch_model|mcp__hearthbot__set_effort_level|mcp__github__(create|merge|update)_pull_request|mcp__github__enable_pr_auto_merge)$/ }, async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && !('deny' in r && r.deny !== undefined)) void meldenGedrosselt($, 0).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  // Mitten in einer langen Runde regelmäßig melden (Kontext, PR und CI), auch ohne Listen- oder Modellwechsel.
  on('tool.call', { tool: /^(Bash|Edit|Write)$/ }, async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && runde) void meldenGedrosselt($, 120).catch(() => undefined)
    return r
  }).catch(($, e, next) => next(e))

  // Wächter: kein Push direkt auf main/master.
  on('tool.call', { tool: 'Bash' }, ($, e, next) => {
    const c = e.command
    const push = /\bgit\b[^\n;&|]*\bpush\b/.test(c)
    const zuMain = /\bpush\b[^\n;&|]*(\s|:|\/)(main|master)(\s|$|;|&|\|)/.test(c)
    return push && zuMain
      ? { deny: 'Cockpit-Regel: nie direkt auf main/master pushen. Arbeite auf einem Branch und öffne einen Pull Request.' }
      : next(e)
  }).catch(($, e, next) => next(e))

  // Wächter: Modell-Obergrenze, Fable nur nach Rückfrage.
  on('tool.call', { tool: 'mcp__hearthbot__switch_model' }, ($, e, next) => {
    const modell = String((e as { model?: unknown }).model ?? '')
    const fable = familieVon(modell) === 'fable'
    const erlaubt = /fable/i.test(letzterNutzerText)
    if (ueberGrenze(modell, cfg.maxModell) && !(fable && erlaubt)) {
      return {
        deny: `Cockpit-Regel: ${modellName(modell)} liegt über der Obergrenze ${familieName(cfg.maxModell)}${fable ? '. Fable nur, nachdem der Nutzer es ausdrücklich bestätigt hat' : ''}.`,
      }
    }
    return next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'Cockpit-Regel konnte nicht geprüft werden.' }))

  // Werkzeuge für das Modell.
  on('tool.call', { tool: 'mcp__thread-cockpit__melden' }, async ($, e) => {
    const x = e as unknown as {
      aufgabenart?: string; meilenstein?: string; repo?: string
      issues?: { nummer: number; stand: Issue['stand']; repo?: string }[]
    }
    const art = (AUFGABENARTEN as readonly string[]).includes(x.aufgabenart ?? '') ? (x.aufgabenart as Aufgabenart) : undefined
    const vorher = await read($, arbeitAtom)
    const repo = x.repo ?? vorher.repo ?? cfg.repo
    const issues: Issue[] = []
    for (const i of x.issues ?? []) {
      const r = i.repo ?? repo
      issues.push({ nummer: i.nummer, stand: i.stand, repo: r, titel: r ? await issueTitel($, r, i.nummer) : undefined })
    }
    if (art !== undefined && art !== vorher.art) {
      await update($, threadAtom, t => ({ ...t, karteId: undefined }))
    }
    await update($, arbeitAtom, a => ({
      art: art ?? a.art,
      meilenstein: x.meilenstein ?? a.meilenstein,
      repo: repo ?? a.repo,
      issues: x.issues ? issues : a.issues,
    }))
    await nutzungLesen($)
    const l = await lage($)
    let hinweis = ''
    if (l.empfehlung && weichtAb(l.empfehlung, l.modell, l.effort)) {
      hinweis = l.automatik
        ? `\nAutomatik an: ${await umstellen($, l.empfehlung)}.`
        : `\nEmpfehlung weicht ab: ${familieName(l.empfehlung.familie)} · ${effortName(l.empfehlung.effort)} (${l.empfehlung.grund}). Die Mod bietet dem Nutzer nach deiner nächsten Antwort eine Karte an.`
    }
    const text = `Gemeldet. Statuszeile: ${statuszeile(await lage($), cfg)}${hinweis}`
    return { result: text, text }
  })

  on('tool.call', { tool: 'mcp__thread-cockpit__uebernehmen' }, async $ => {
    await nutzungLesen($)
    const v = await vorschlag($)
    const text = v ? `Erledigt: ${await umstellen($, v)}.` : 'Keine Empfehlung vorhanden: erst melden aufrufen.'
    return { result: text, text }
  })

  on('tool.call', { tool: 'mcp__thread-cockpit__automatik' }, async ($, e) => {
    const x = e as unknown as { an?: boolean; fuer?: string }
    const an = x.an === true
    if (x.fuer === 'projekt') {
      await speichereEinstellungen($, { automatik: an })
      if (cfg.cockpitUrl) await dbSetzen($, 'projekt', 'einstellungen', { automatik: an })
    } else {
      await update($, threadAtom, t => ({ ...t, automatik: an }))
    }
    let text = `Automatik ${an ? 'an' : 'aus'} (${x.fuer === 'projekt' ? 'ganzes Projekt' : 'dieser Thread'}).`
    const v = await vorschlag($)
    if (an && v && weichtAb(v, await aktuellesModell($), schritt.effort)) text += ` ${await umstellen($, v)}.`
    return { result: text, text }
  })

  on('tool.call', { tool: 'mcp__thread-cockpit__einrichten' }, async ($, e) => {
    const x = e as unknown as Partial<Pick<Einstellungen, 'cockpitUrl' | 'threadLink' | 'repo' | 'maxModell'>>
    const patch: Partial<Einstellungen> = {}
    if (x.cockpitUrl) patch.cockpitUrl = x.cockpitUrl
    if (x.threadLink) patch.threadLink = x.threadLink
    if (x.repo) patch.repo = x.repo
    if (x.maxModell) patch.maxModell = x.maxModell
    if (Object.keys(patch).length > 0) {
      await speichereEinstellungen($, patch)
      await berichten($).catch(() => undefined)
      const text = `Gespeichert in ${await basis($)}/einstellungen.json: ${JSON.stringify(patch)}`
      return { result: text, text }
    }
    const text = `Cockpit-Seite einrichten:
1. Veröffentliche die Datei ${$.plugin.root}/cockpit/index.html mit dem Artifact-Werkzeug als neue Seite, capabilities {"db":{},"user":{}}.
2. Rufe ${T('einrichten')} mit cockpitUrl (die Adresse der Seite) und threadLink auf. threadLink ist die Adresse eines Threads mit {thread} als Platzhalter, z. B. https://claude.ai/code/project/<Projekt-ID>?thread={thread}.
Aktuelle Einstellungen: ${JSON.stringify({ ...cfg, regeln: undefined })}`
    return { result: text, text }
  })

  // C: Panel in Claude Code Desktop und Terminal.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    const l = await lage($)
    const a = await read($, arbeitAtom)
    const aufg = (await read($, aufgabenAtom)).liste
    const abw = weichtAb(l.empfehlung, l.modell, l.effort)
    const k = l.kontextProzent
    const kFarbe = k === undefined ? undefined : k >= cfg.kontextRot ? 'red' : k >= cfg.kontextGelb ? 'yellow' : 'green'
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold>Diese Sitzung</Text>
          <Text>{modellName(l.modell)} · Effort {effortName(l.effort)}</Text>
          {k !== undefined && <Text color={kFarbe}>Kontext {k} %</Text>}
          {nutzung.limit5 !== undefined && (
            <Text dimColor>Limit 5 Std. {nutzung.limit5} % · 7 Tage {nutzung.limit7 ?? '?'} %</Text>
          )}
        </Box>
        <Box flexDirection="column">
          <Text bold>Arbeit</Text>
          {a.meilenstein && <Text>Meilenstein {a.meilenstein}</Text>}
          {a.issues.length === 0 && <Text dimColor>Noch nichts gemeldet.</Text>}
          {a.issues.map(i => {
            const url = issueUrl(i)
            const label = `${i.stand === 'fertig' ? '✓ ' : ''}#${i.nummer} ${i.titel ?? ''}`
            return url ? <Link href={url}>{label}</Link> : <Text>{label}</Text>
          })}
        </Box>
        <Box flexDirection="column">
          <Text bold>Aufgaben</Text>
          {!aufg && <Text dimColor>Keine Aufgabenliste.</Text>}
          {aufg && (
            <Text>
              {zaehlen(aufg.punkte).fertig} von {aufg.punkte.length} erledigt
            </Text>
          )}
          {aufg?.punkte.slice(0, 12).map((p, n) => (
            <Text key={`p${n}`} color={p.stand === 'dran' ? 'yellow' : undefined} dimColor={p.stand === 'fertig'}>
              {p.stand === 'fertig' ? '✓' : p.stand === 'dran' ? '✱' : '○'} {p.text}
            </Text>
          ))}
        </Box>
        <Box flexDirection="column">
          <Text bold>Empfehlung</Text>
          {!l.empfehlung && <Text dimColor>Keine (Aufgabenart unbekannt)</Text>}
          {l.empfehlung && (
            <Text color={abw ? 'yellow' : undefined}>
              {familieName(l.empfehlung.familie)} · {effortName(l.empfehlung.effort)}
            </Text>
          )}
          {l.empfehlung && <Text dimColor>{l.empfehlung.grund}</Text>}
          {abw && l.empfehlung && (
            <Button
              key="uebernehmen"
              onPress={async () => {
                const v = await vorschlag($)
                if (v) await umstellen($, v)
              }}
            >
              Übernehmen
            </Button>
          )}
          <Button
            key="automatik"
            onPress={async () => {
              await update($, threadAtom, t => ({ ...t, automatik: !(t.automatik ?? cfg.automatik) }))
            }}
          >
            {`Automatik: ${l.automatik ? 'an' : 'aus'}`}
          </Button>
        </Box>
      </Box>
    )
  })
}

// Für Tests: reine Bausteine dieser Datei.
export const _intern = { basisPfad, istEffort }
export type { Familie }
