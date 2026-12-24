import { expect, test } from 'claude-code/testing'

import { MODELL_ID, STANDARD, empfehlen, limitPrognose, projektName, standardEffort, wirksameArt, issueLink, statuszeile, ueberGrenze, weichtAb } from './lib/modelle'

test('Umsetzung empfiehlt Sonnet mittel, Recherche Opus hoch', () => {
  expect(empfehlen('umsetzung', STANDARD, undefined)?.familie).toBe('sonnet')
  expect(empfehlen('recherche', STANDARD, undefined)).toMatchObject({ familie: 'opus', effort: 'high' })
  expect(empfehlen(undefined, STANDARD, undefined)).toBeUndefined()
})

test('Obergrenze deckelt die Empfehlung', () => {
  const cfg = { ...STANDARD, maxModell: 'sonnet' as const }
  expect(empfehlen('recherche', cfg, undefined)?.familie).toBe('sonnet')
})

test('Hohes 5-Stunden-Limit ändert die Wahl nicht, es warnt nur', () => {
  expect(empfehlen('recherche', STANDARD, 99)).toMatchObject({ familie: 'opus', effort: 'high' })
  expect(empfehlen('recherche', STANDARD, 99)?.grund).toContain('Limit')
  expect(empfehlen('umsetzung', STANDARD, 99)).toMatchObject({ familie: 'sonnet', effort: 'medium' })
  expect(empfehlen('recherche', STANDARD, 10)?.grund).not.toContain('Limit')
})

test('Abweichung und Obergrenze', () => {
  const v = empfehlen('umsetzung', STANDARD, undefined)
  expect(weichtAb(v, 'claude-opus-5-6', 'medium')).toBe(true)
  expect(weichtAb(v, 'claude-sonnet-5-6', 'medium')).toBe(false)
  expect(ueberGrenze('claude-fable-5-2', 'opus')).toBe(true)
  expect(ueberGrenze('claude-opus-5-6', 'opus')).toBe(false)
})

test('Issue als Markdown-Link mit Nummer und Titel', () => {
  const t = issueLink({ nummer: 904, titel: 'Datenquelle gestört', repo: 'BeZag84/Heimatkulisse', stand: 'dran' })
  expect(t).toBe('[#904 Datenquelle gestört](https://github.com/BeZag84/Heimatkulisse/issues/904)')
})

test('Statuszeile enthält Meilenstein, Issues, Modell und Kontext', () => {
  const z = statuszeile(
    {
      meilenstein: 'Sprint 28.11.',
      issues: [{ nummer: 903, stand: 'fertig', repo: 'a/b', titel: 'X' }],
      modell: 'claude-opus-5-6',
      effort: 'high',
      kontextProzent: 88,
      automatik: false,
    },
    STANDARD,
  )
  expect(z).toContain('Sprint 28.11.')
  expect(z).toContain('Fertig [#903 X]')
  expect(z).toContain('Opus 5.6 · hoch')
  expect(z).toContain('Übergabe schreiben')
})

test('Standard-Effort je Familie und großer Umbau bleibt bei Opus mittel', () => {
  expect(standardEffort('claude-opus-5-6')).toBe('medium')
  expect(standardEffort('claude-sonnet-5-6')).toBe('high')
  expect(empfehlen('umbau', STANDARD, undefined)).toMatchObject({ familie: 'opus', effort: 'medium' })
})

test('Melderunde „ci“ zählt nicht, solange Issues dran sind', () => {
  const dran = [{ nummer: 934, stand: 'dran' as const }]
  expect(wirksameArt('ci', dran)).toBe('umsetzung')
  expect(wirksameArt('ci', [])).toBe('ci')
  expect(wirksameArt('recherche', dran)).toBe('recherche')
})

test('Projektname: Einstellung, sonst Repository-Name', () => {
  const cfg = { projekte: { 'BeZag84/heimatkulisse': 'Heimatkulisse' } }
  expect(projektName('bezag84/HeimatKulisse', cfg)).toBe('Heimatkulisse')
  expect(projektName('BeZag84/pfotenbegleiter', cfg)).toBe('pfotenbegleiter')
  expect(projektName(undefined, cfg)).toBeUndefined()
})

test('Limit-Prognose aus dem Anstieg', () => {
  const h = 3600_000
  expect(limitPrognose([{ t: 0, p: 20 }, { t: h, p: 40 }], h)).toBe(h + 3 * h)
  expect(limitPrognose([{ t: 0, p: 40 }, { t: h, p: 40 }], h)).toBeUndefined()
  expect(limitPrognose([{ t: 0, p: 40 }], h)).toBeUndefined()
})

test('CI und Umsetzung werden nie auf Haiku gelegt', () => {
  expect(empfehlen('ci', STANDARD, undefined)?.familie).toBe('sonnet')
  expect(empfehlen('umsetzung', STANDARD, 99)?.familie).toBe('sonnet')
})

test('Bei vollem Kontext bleibt ein größeres Modell, ein Aufstieg bleibt erlaubt', () => {
  expect(empfehlen('umsetzung', STANDARD, undefined, { kontext: 70, aktuell: 'opus' })?.familie).toBe('opus')
  expect(empfehlen('umsetzung', STANDARD, undefined, { kontext: 30, aktuell: 'opus' })?.familie).toBe('sonnet')
  expect(empfehlen('recherche', STANDARD, undefined, { kontext: 90, aktuell: 'sonnet' })?.familie).toBe('opus')
})

test('Standard-Kennungen zeigen auf die aktuellen Modelle', () => {
  expect(MODELL_ID.opus).toBe('claude-opus-5-6')
  expect(MODELL_ID.sonnet).toBe('claude-sonnet-5-6')
})
