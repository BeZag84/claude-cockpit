# Thread-Cockpit

Eine Mod für Claude (Claude Code und Claude Projects), die den Überblick über viele Threads behält. Sie zeigt je Thread Meilenstein, Issues (Nummer und Titel als Link auf GitHub), laufendes Modell, Effort, Kontext-Füllstand und eine Empfehlung für Modell und Effort. Nichts darin ist auf ein Projekt festgelegt.

## Was sie tut

- **Statuszeile unter jeder Thread-Antwort** (nur in Projects-Threads): Meilenstein, Issues, Modell · Effort, Kontext, Tipp.
- **Übernehmen-Karte**, sobald die Empfehlung vom laufenden Modell abweicht: „Übernehmen“, „So lassen“, „Immer automatisch folgen“.
- **Automatik**, je Thread oder für das ganze Projekt. Die Obergrenze (Standard Opus) gilt auch dort, Fable nur, wenn der Nutzer es selbst nennt.
- **Cockpit-Seite** (Artifact mit Datenbank): Fortschrittsringe und Balken für Threads, Issues, 5-Stunden- und Wochenlimit mit Prognose, Threads nach Projekt gegliedert, Meilenstein-Fortschritt, Filter, Limit-Verlauf, „Alle Empfehlungen übernehmen“, Wartet auf dich, offene PRs, Verbrauch.
- **Panel und Statuszeile** in Claude Code Desktop und im Terminal (`/cockpit`).
- **Wächter**: Kontext-Übergabe ab 85 %, sparsamere Empfehlung ab 80 % Limit, kein Push direkt auf main/master, keine Modellwahl über der Obergrenze.

## Was nicht geht

Die Projects-Oberfläche zeichnet keine Mod-Panels. Dort erscheinen die Infos deshalb in den Antworten und auf der Cockpit-Seite. Das volle Panel gibt es nur in Claude Code Desktop und im Terminal.

## Installation

```
/plugin marketplace add BeZag84/claude-cockpit
/plugin install thread-cockpit@claude-cockpit
```

Danach einmal im Projekt die Cockpit-Seite einrichten: den Thread bitten, das Werkzeug `einrichten` aufzurufen. Es nennt die Datei `cockpit/index.html`, die als Artifact mit Datenbank veröffentlicht wird, und speichert deren Adresse in `einstellungen.json`.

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
