// Reine Logik ohne Zugriff auf die Engine: Modelle, Empfehlung, Statuszeile.
// Alles hier ist projektunabhängig und über die Einstellungen überschreibbar.

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Familie = 'haiku' | 'sonnet' | 'opus' | 'fable'

export type Aufgabenart =
  | 'recherche'
  | 'konzept'
  | 'issues'
  | 'fehlersuche'
  | 'umsetzung'
  | 'umbau'
  | 'korrektur'
  | 'doku'
  | 'ci'
  | 'sonstiges'

export const AUFGABENARTEN: readonly Aufgabenart[] = [
  'recherche', 'konzept', 'issues', 'fehlersuche', 'umsetzung',
  'umbau', 'korrektur', 'doku', 'ci', 'sonstiges',
]

export type Vorschlag = { familie: Familie; effort: Effort; grund: string }

export type Einstellungen = {
  /** Höchstes Modell, das Empfehlung und Automatik wählen dürfen. */
  maxModell: Familie
  /** Ab diesem Kontext-Füllstand (Prozent) gelb bzw. rot. */
  kontextGelb: number
  kontextRot: number
  /** Ab dieser Auslastung des 5-Stunden-Limits (Prozent) wird sparsamer empfohlen. */
  limitSchwelle: number
  /** Regeln je Aufgabenart; fehlt eine Art, gibt es keine Empfehlung. */
  regeln: Partial<Record<Aufgabenart, Vorschlag>>
  /** Projektweite Automatik (immer der Empfehlung folgen). */
  automatik: boolean
  /** Adresse der Cockpit-Seite (Artifact mit Datenbank), falls eingerichtet. */
  cockpitUrl?: string
  /** Link-Vorlage zu einem Thread, {thread} wird ersetzt. */
  threadLink?: string
  /** Standard-Repository „owner/name“ für Issue-Links. */
  repo?: string
  /** Anzeigename je Repository, z. B. { "BeZag84/heimatkulisse": "Heimatkulisse" }. */
  projekte?: Record<string, string>
}

export const STANDARD: Einstellungen = {
  maxModell: 'opus',
  kontextGelb: 70,
  kontextRot: 85,
  limitSchwelle: 80,
  automatik: false,
  regeln: {
    recherche: { familie: 'opus', effort: 'high', grund: 'Recherche entscheidet die Richtung' },
    konzept: { familie: 'opus', effort: 'high', grund: 'Konzept und Entwurf brauchen Überblick' },
    issues: { familie: 'opus', effort: 'high', grund: 'Issues schreiben legt die Qualität fest' },
    fehlersuche: { familie: 'opus', effort: 'high', grund: 'Fehlersuche braucht Tiefe' },
    umsetzung: { familie: 'sonnet', effort: 'medium', grund: 'Kleines bis mittleres Issue nach freigegebenem Entwurf (bei Unsicherheit /advisor opus)' },
    umbau: { familie: 'opus', effort: 'medium', grund: 'Großer Umbau über viele Dateien' },
    korrektur: { familie: 'sonnet', effort: 'low', grund: 'Kleine Korrektur' },
    doku: { familie: 'sonnet', effort: 'low', grund: 'Doku nachziehen' },
    ci: { familie: 'sonnet', effort: 'low', grund: 'CI nachsehen und bei Bedarf beheben' },
  },
}

/** Ab dieser Auslastung des 5-Stunden-Limits wird auch der Effort gesenkt. */
export const LIMIT_SEHR_KNAPP = 95
/** Ab diesem Kontext-Füllstand lohnt ein Wechsel auf ein kleineres Modell nicht mehr. */
export const KONTEXT_KEIN_WECHSEL = 60

const RANG: Record<Familie, number> = { haiku: 0, sonnet: 1, opus: 2, fable: 3 }
const FAMILIEN: readonly Familie[] = ['haiku', 'sonnet', 'opus', 'fable']
const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** Neueste Modell-Kennung je Familie (Stand Engine-Build), änderbar über die Einstellungen. */
export const MODELL_ID: Record<Familie, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-2',
}

export function familieVon(modell: string | undefined): Familie | undefined {
  const m = (modell ?? '').toLowerCase()
  return FAMILIEN.find(f => m.includes(f))
}

export function modellName(modell: string | undefined): string {
  if (modell === undefined || modell === '') return 'unbekannt'
  const f = familieVon(modell)
  if (f === undefined) return modell
  const v = /(\d+)[-.](\d+)/.exec(modell)
  const name = f.charAt(0).toUpperCase() + f.slice(1)
  return v === null ? name : `${name} ${v[1]}.${v[2]}`
}

export function familieName(f: Familie): string {
  return modellName(MODELL_ID[f])
}

const EFFORT_NAME: Record<Effort, string> = {
  low: 'niedrig', medium: 'mittel', high: 'hoch', xhigh: 'sehr hoch', max: 'maximal',
}

export function effortName(e: Effort | number | string | undefined): string {
  if (e === undefined) return 'Standard'
  if (typeof e === 'number') return String(e)
  return EFFORT_NAME[e as Effort] ?? e
}

/** Standard-Effort je Modellfamilie laut Anthropic-Doku (Modellwahl). */
export function standardEffort(modell: string | undefined): Effort | undefined {
  const f = familieVon(modell)
  if (f === 'fable' || f === 'sonnet') return 'high'
  if (f === 'opus' || f === 'haiku') return 'medium'
  return undefined
}

export function istEffort(e: unknown): e is Effort {
  return typeof e === 'string' && (EFFORTS as readonly string[]).includes(e)
}

/**
 * Die Art, nach der empfohlen wird: Hat ein Thread Issues „dran“, gilt eine
 * Melde- oder Pausenrunde (ci, sonstiges) nicht, dann zählt die Umsetzung.
 */
export function wirksameArt(art: Aufgabenart | undefined, issues: readonly Issue[]): Aufgabenart | undefined {
  const hatArbeit = issues.some(i => i.stand === 'dran')
  if (hatArbeit && (art === 'ci' || art === 'sonstiges' || art === undefined)) return 'umsetzung'
  return art
}

/** Empfehlung für eine Aufgabenart, gedeckelt und bei hoher Limit-Auslastung sparsamer. */
export function empfehlen(
  art: Aufgabenart | undefined,
  cfg: Einstellungen,
  limitProzent: number | undefined,
  umfeld: { kontext?: number; aktuell?: Familie } = {},
): Vorschlag | undefined {
  if (art === undefined) return undefined
  const regel = cfg.regeln[art]
  if (regel === undefined) return undefined
  let { familie, effort, grund } = regel
  if (RANG[familie] > RANG[cfg.maxModell]) {
    familie = cfg.maxModell
    grund += `, gedeckelt auf ${familieName(familie)}`
  }
  if (limitProzent !== undefined && limitProzent >= cfg.limitSchwelle) {
    // Bei knappem Limit nur Opus auf Sonnet senken; der Effort bleibt, Haiku nur laut Tabelle.
    if (familie === 'opus' || familie === 'fable') {
      familie = 'sonnet'
      grund += `, sparsamer wegen 5-Stunden-Limit (${limitProzent} %)`
    } else {
      grund += `, Limit knapp (${limitProzent} %)`
    }
    // Fast am Limit: Effort eine Stufe tiefer, aber nie unter „mittel“ und nie unter die Tabelle.
    if (limitProzent >= LIMIT_SEHR_KNAPP && effort === 'high') {
      effort = 'medium'
      grund += ', Effort gesenkt'
    }
  }
  // Voller Kontext: Ein Wechsel auf ein kleineres Modell liest den ganzen Verlauf neu
  // (Cache weg) und kostet oft mehr, als er spart. Dann nur den Effort anpassen.
  const aktuell = umfeld.aktuell
  if (
    aktuell !== undefined && umfeld.kontext !== undefined && umfeld.kontext >= KONTEXT_KEIN_WECHSEL &&
    RANG[aktuell] > RANG[familie] && RANG[aktuell] <= RANG[cfg.maxModell]
  ) {
    familie = aktuell
    grund += ', Modell bleibt (Kontext schon voll, Wechsel lohnt nicht)'
  }
  return { familie, effort, grund }
}

/** Ob das laufende Modell/Effort von der Empfehlung abweicht. */
export function weichtAb(
  v: Vorschlag | undefined,
  modell: string | undefined,
  effort: Effort | number | string | undefined,
): boolean {
  if (v === undefined) return false
  return familieVon(modell) !== v.familie || (effort !== undefined && effort !== v.effort)
}

/** Ob ein Modellwunsch über der Obergrenze liegt. */
export function ueberGrenze(modell: string, max: Familie): boolean {
  const f = familieVon(modell)
  return f !== undefined && RANG[f] > RANG[max]
}

export type Issue = {
  nummer: number
  titel?: string
  repo?: string
  stand: 'dran' | 'fertig' | 'offen'
}

export function issueUrl(i: Issue): string | undefined {
  return i.repo === undefined ? undefined : `https://github.com/${i.repo}/issues/${i.nummer}`
}

function mdEscape(t: string): string {
  return t.replace(/([\\[\]*_`])/g, '\\$1')
}

/** Issue als Markdown-Link „#Nr Titel“. */
export function issueLink(i: Issue): string {
  const text = mdEscape(`#${i.nummer}${i.titel ? ' ' + kuerzen(i.titel, 70) : ''}`)
  const url = issueUrl(i)
  return url === undefined ? text : `[${text}](${url})`
}

export function kuerzen(t: string, n: number): string {
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…'
}

export type Lage = {
  meilenstein?: string
  issues: Issue[]
  modell?: string
  effort?: Effort | number | string
  kontextProzent?: number
  empfehlung?: Vorschlag
  automatik: boolean
  umgestellt?: string
}

/** Die graue Statuszeile unter einer Thread-Antwort (Markdown). */
export function statuszeile(l: Lage, cfg: Einstellungen): string {
  const teile: string[] = []
  if (l.meilenstein) teile.push(`Meilenstein ${mdEscape(l.meilenstein)}`)
  const dran = l.issues.filter(i => i.stand === 'dran')
  const fertig = l.issues.filter(i => i.stand === 'fertig')
  const offen = l.issues.filter(i => i.stand === 'offen')
  if (fertig.length > 0) teile.push(`Fertig ${fertig.map(issueLink).join(', ')}`)
  if (dran.length > 0) teile.push(`Dran ${dran.map(issueLink).join(', ')}`)
  if (offen.length > 0) teile.push(`noch ${offen.length} offen`)
  teile.push(`${modellName(l.modell)} · ${effortName(l.effort)}`)
  if (l.kontextProzent !== undefined) {
    const p = l.kontextProzent
    const marke = p >= cfg.kontextRot ? ' (voll, Übergabe schreiben)' : p >= cfg.kontextGelb ? ' (wird voll)' : ''
    teile.push(`Kontext ${p} %${marke}`)
  }
  if (l.umgestellt) teile.push(l.umgestellt)
  else if (l.empfehlung && weichtAb(l.empfehlung, l.modell, l.effort)) {
    teile.push(`Tipp: ${familieName(l.empfehlung.familie)} · ${effortName(l.empfehlung.effort)}`)
  }
  if (l.automatik) teile.push('Automatik an')
  return teile.join(' · ')
}

/** Anzeigename des Projekts: Eintrag in den Einstellungen, sonst der Repository-Name. */
export function projektName(repo: string | undefined, cfg: Pick<Einstellungen, 'projekte'>): string | undefined {
  if (!repo) return undefined
  const eigener = cfg.projekte?.[repo] ?? Object.entries(cfg.projekte ?? {}).find(([k]) => k.toLowerCase() === repo.toLowerCase())?.[1]
  return eigener ?? repo.split('/').pop() ?? repo
}

/** Wann ein Limit bei gleichbleibendem Tempo erreicht ist (Millisekunden seit 1970), sonst undefined. */
export function limitPrognose(
  proben: readonly { t: number; p: number }[],
  jetzt: number,
): number | undefined {
  if (proben.length < 2) return undefined
  const a = proben[0]
  const b = proben[proben.length - 1]
  if (!a || !b) return undefined
  const dt = b.t - a.t
  const dp = b.p - a.p
  if (dt <= 0 || dp <= 0 || b.p >= 100) return undefined
  const ms = ((100 - b.p) / dp) * dt
  return Math.max(jetzt, b.t) + ms
}
