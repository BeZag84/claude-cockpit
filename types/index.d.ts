export type CockpitEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type CockpitFamilie = 'haiku' | 'sonnet' | 'opus' | 'fable'
export type CockpitAufgabenart =
  | 'recherche' | 'konzept' | 'issues' | 'fehlersuche' | 'umsetzung'
  | 'umbau' | 'korrektur' | 'doku' | 'ci' | 'sonstiges'

export type CockpitIssue = {
  nummer: number
  titel?: string
  repo?: string
  stand: 'dran' | 'fertig' | 'offen'
}

export type Arbeit = {
  art?: CockpitAufgabenart
  meilenstein?: string
  repo?: string
  issues: CockpitIssue[]
}

export type ThreadZustand = {
  /** null: die projektweite Einstellung gilt */
  automatik: boolean | null
  /** Schlüssel der schon angebotenen Karten (Aufgabe, Issue, Empfehlung) */
  angeboten: string[]
  /** Nachrichten-Kennung der offenen Übernehmen-Karte */
  karteId?: string
  /** Hinweis für die nächste Statuszeile nach einer Umstellung */
  umgestellt?: string
  /** Umstellung je Anfrage, wo keine Projects-Werkzeuge da sind */
  ersatz?: { familie: CockpitFamilie; effort: CockpitEffort }
}

declare module 'claude-code' {
  interface PluginState {
    'thread-cockpit': { arbeit: Shaped<Arbeit>; thread: Shaped<ThreadZustand> }
  }
}
