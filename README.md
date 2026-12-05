# Thread-Cockpit

Eine Mod für Claude (Claude Code und Claude Projects), die den Überblick über viele Threads behält. Sie zeigt je Thread Meilenstein, Issues (Nummer und Titel als Link auf GitHub), laufendes Modell, Effort, Kontext-Füllstand und eine Empfehlung für Modell und Effort. Nichts darin ist auf ein Projekt festgelegt.

## Was sie tut

- **Statuszeile unter jeder Thread-Antwort** (nur in Projects-Threads): Meilenstein, Issues, Modell · Effort, Kontext, Tipp.
- **Übernehmen-Karte**, sobald die Empfehlung vom laufenden Modell abweicht: „Übernehmen“, „So lassen“, „Immer automatisch folgen“.
- **Automatik**, je Thread oder für das ganze Projekt. Die Obergrenze (Standard Opus) gilt auch dort, Fable nur, wenn der Nutzer es selbst nennt.
- **Cockpit-Seite** (Artifact mit Datenbank): Fortschrittsringe und Balken für Threads, Issues, 5-Stunden- und Wochenlimit mit Prognose, Threads nach Projekt gegliedert, Meilenstein-Fortschritt, Filter, Limit-Verlauf, „Alle Empfehlungen übernehmen“, Wartet auf dich, offene PRs, Verbrauch.
- **Panel und Statuszeile** in Claude Code Desktop und im Terminal (`/cockpit`).
- **Aufgabenliste je Thread**: Die Cockpit-Seite zeigt für jeden Thread seine interne Aufgabenliste mit Fortschritt (fertig ✓, dran ✱, offen ○), den Schritt, an dem er gerade ist, und aufgeklappt alle Punkte. Quellen: die Fortschritts-Checkliste in Projects-Threads, `TodoWrite` und `TaskCreate`/`TaskUpdate` in Claude Code. Die Mod schreibt die Liste bei jedem Aufruf mit; für Threads ohne (neue) Mod liest sie die Liste alle zehn Minuten aus deren Sitzungsverlauf (`claude-code-remote` `list_events`, höchstens vier Threads je Durchgang, nur nach neuer Aktivität). Solche Listen sind auf der Seite mit „aus dem Verlauf gelesen“ markiert.
- **Wächter**: Kontext-Übergabe ab 85 %, Limit-Warnung ab 80 %, kein Push direkt auf main/master, keine Modellwahl über der Obergrenze.

## Aktualität (ab 0.5.0)

Die Seite bekommt ihre Daten nur, wenn ein Thread mit Mod meldet (Rundenbeginn, Rundenende, Werkzeugaufrufe, ab 0.5.0 zusätzlich alle fünf Minuten solange eine Sitzung lebt). Damit nichts Veraltetes wie aktuell wirkt: Limits tragen ihre Messzeit, ein abgelaufenes Fenster zeigt „zurückgesetzt“ statt des alten Prozentwerts, ein Banner nennt das Alter der letzten Meldung, „arbeitet“ mit altem Stand wird zu „arbeitet? Stand vor …“, und die Seite rechnet alle 30 Sekunden Alter und Fristen neu. Selbstmeldungen, die alt und von der Projektliste widerlegt sind, werden aktiv abgefragt.

## Was nicht geht

Die Projects-Oberfläche zeichnet keine Mod-Panels. Dort erscheinen die Infos deshalb in den Antworten und auf der Cockpit-Seite. Das volle Panel gibt es nur in Claude Code Desktop und im Terminal.

## Installation

```
/plugin marketplace add BeZag84/claude-cockpit
/plugin install thread-cockpit@claude-cockpit
```

**Für alle neuen Cloud-Sitzungen automatisch** (Projects-Threads und Koordinator): diese zwei Zeilen ans Ende des Setup-Skripts der Cloud-Umgebung des Projekts. Jede neu gebaute Sitzung holt dabei die jeweils neueste Version; laufende Sitzungen behalten ihre Version, bis sie neu starten.

```
claude plugin marketplace add BeZag84/claude-cockpit || true
claude plugin install thread-cockpit@claude-cockpit || true
```

Ab 0.4.1 findet die Mod die Cockpit-Seite selbst (die Seite „Thread-Cockpit“ in deiner Artifact-Liste, angeheftete zuerst) und bildet Thread-Links aus der Thread-Kennung. Ein neues Projekt braucht also keine Einrichtung mehr.

Sonst einmal im Projekt die Cockpit-Seite einrichten: den Thread bitten, das Werkzeug `einrichten` aufzurufen. Es nennt die Datei `cockpit/index.html`, die als Artifact mit Datenbank veröffentlicht wird, und speichert deren Adresse in `einstellungen.json`.

## Einstellungen

`einstellungen.json` liegt im Projekt unter `/mnt/project-files/.claude-cockpit/` (Projects) oder `.claude/cockpit/` (Claude Code). Fehlt eine Angabe, gilt der Standard aus `hooks/lib/modelle.ts`.

| Feld | Bedeutung |
| --- | --- |
| `maxModell` | höchstes Modell für Empfehlung und Automatik (`opus`) |
| `kontextGelb`, `kontextRot` | Schwellen in Prozent (70, 85) |
| `limitSchwelle` | ab dieser 5-Stunden-Auslastung wird sparsamer empfohlen (80) |
| `regeln` | Empfehlung je Aufgabenart: `{ familie, effort, grund }` |
| `automatik` | Automatik für das ganze Projekt |
| `cockpitUrl` | Adresse der Cockpit-Seite |
| `threadLink` | Link-Vorlage mit `{thread}` |
| `repo` | Standard-Repository für Issue-Links |
| `projekte` | Anzeigename je Repository, z. B. `{ "BeZag84/heimatkulisse": "Heimatkulisse" }`; danach gruppiert die Cockpit-Seite |

## Entwicklung

`claude plugin validate .` prüft, `claude plugin test .` führt die Tests aus. Die reine Logik steht in `hooks/lib/modelle.ts`, die Engine-Anbindung in `hooks/register.tsx`, die Cockpit-Seite in `cockpit/index.html`.

Entwurf und Begründung: https://claude.ai/artifact/8L9b2CnpXGUoyZmBoGyqSp

## Empfehlungslogik (Stand 28.11., nach Anthropic-Doku)

Quellen: [Effort](https://platform.claude.com/docs/en/build-with-claude/effort), [Modellwahl](https://platform.claude.com/docs/en/about-claude/models/choosing-a-model), [Kosten in Claude Code](https://code.claude.com/docs/en/costs), [Advisor](https://code.claude.com/docs/en/advisor).

- Umsetzung: Sonnet · mittel (Doku: „start at medium for well-specified tasks“). Recherche, Konzept, Issues, Fehlersuche: Opus · hoch. Umbau: Opus · mittel (Opus 5.5 Standard).
- Nie Haiku als Standard: bei „low“ überspringt Haiku Suchen und Prüfschritte. CI/Nachsehen läuft auf Sonnet · niedrig.
- Nie xhigh/max von selbst: laut Doku nur, wenn ein Qualitätsgewinn gemessen wurde.
- Das 5-Stunden-Limit ändert die Wahl nicht (gleichbleibende Qualität, Entscheidung Benny 28.11.), es warnt nur ab 80 %.
- Kontext ≥ 60 %: kein Wechsel auf ein kleineres Modell (Cache-Verlust, voller Verlauf wird neu gelesen). Aufstieg bleibt erlaubt.
- Tipp bei Sonnet-Umsetzung: `/advisor opus` holt Opus nur an Entscheidungspunkten und ist laut Doku meist günstiger als Opus durchgehend.
