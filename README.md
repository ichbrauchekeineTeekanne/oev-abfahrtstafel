# ÖV-Abfahrtstafel

Modul 291 – Oberflächen (UIs) mit Webtechnologien entwickeln
Benjamin Densham, BBZ BL

## Über das Projekt

Die Webseite zeigt die nächsten Abfahrten einer Haltestelle in der Schweiz an. Die Darstellung sieht aus wie die orangen LED-Anzeigen an den Tram- und Bushaltestellen in Basel (Linie | Ziel | Abfahrt in Minuten).

### Funktionen

- Haltestelle eingeben, mit Vorschlägen beim Tippen (Autovervollständigung)
- Haltestelle in der Nähe über den Standort suchen
- Filter nach Tram, Bus und Zug
- Auswahl, wie viele Abfahrten angezeigt werden (5 / 8 / 12 / 20)
- Abfahrt in Minuten, ab 60 Minuten als Uhrzeit, und ein blinkender Punkt, wenn das Fahrzeug gerade abfährt
- Verspätungen werden gelb angezeigt (z.B. `+2`)
- Die Tafel lädt sich alle 30 Sekunden automatisch neu
- Die letzten 5 Haltestellen werden im `localStorage` gespeichert. Einzelne Einträge (×) oder der ganze Verlauf („Alle löschen“) können gelöscht werden
- **Komponenten:** Accordion (Filter), Modal (Details zu einer Abfahrt: Gleis/Kante, Betreiber, Verspätung), Tooltips (Standort-Button, Legende) und Toast (kurze Bestätigungen)
- **Animationen:** Zeilen leuchten nacheinander auf, Modal und Filter blenden ein, Ladeanzeige „LÄDT…“. Alles aus bei „Bewegung reduzieren“
- Antwortet die API nicht innerhalb von 10 Sekunden, wird die Anfrage abgebrochen und eine Meldung angezeigt
- Die Eingaben werden mit JavaScript geprüft (Regex, Leerzeichen, Pflichtfeld) und die Fehlermeldungen sind barrierefrei
- Bei API-Fehlern (keine Verbindung, falscher Statuscode, ungültiges JSON, Haltestelle nicht gefunden) erscheint eine verständliche Meldung

## Verwendete API

**Swiss public transport API** – https://transport.opendata.ch

- Die API ist gratis und braucht keinen API-Key
- Die Daten sind im Format JSON
- CORS ist erlaubt, deshalb kann man sie direkt aus dem Browser mit `fetch()` aufrufen

### Verwendete Endpunkte

| Endpunkt | Wofür | Parameter |
|---|---|---|
| `GET /v1/stationboard` | Abfahrten einer Haltestelle | `station` (Name), `limit` (Anzahl) |
| `GET /v1/locations` | Haltestellen suchen (Vorschläge) | `query` (Text), `type=station` |
| `GET /v1/locations` | Haltestellen in der Nähe | `x` (Breitengrad), `y` (Längengrad), `type=station` |

Beispiel: `https://transport.opendata.ch/v1/stationboard?station=Liestal&limit=10`

### Verwendete Felder aus der Antwort

```json
{
  "station": { "name": "Liestal" },
  "stationboard": [
    {
      "category": "B",
      "number": "80",
      "to": "Reigoldswil, Dorf",
      "stop": {
        "departure": "2026-11-17T09:31:00+0100",
        "delay": 2,
        "prognosis": { "departure": "2026-11-17T09:33:00+0100" }
      }
    }
  ]
}
```

- `category` → Tram (`T`), Bus (`B`) oder Zug (`S`, `IR`, `IC` …)
- `number` → Liniennummer
- `to` → Ziel
- `stop.departure` → geplante Abfahrt, `stop.prognosis.departure` → Echtzeit-Abfahrt
- `stop.delay` → Verspätung in Minuten

## Aufbau

```
oev-app/
├── index.html      Struktur und Formular
├── css/style.css   Gestaltung und LED-Effekt
├── js/script.js    Validierung, API-Anfragen, Aufbereitung, Anzeige, Komponenten
├── fonts/          Schriftdateien (woff2)
└── README.md
```

## Starten

Online: **https://ichbrauchekeineTeekanne.github.io/oev-abfahrtstafel/** (GitHub Pages, wird bei jedem Push automatisch aktualisiert)

Lokal: `index.html` in VS Code mit **Live Server** starten. Eine Internetverbindung ist nötig.

## Tests

| Test | Werkzeug | Ergebnis |
|---|---|---|
| HTML / CSS | W3C Nu Validator | keine Fehler |
| JavaScript | ESLint (recommended) | keine Fehler, keine Warnungen |
| Barrierefreiheit | axe-core, Lighthouse | keine Verstösse |
| Lighthouse (mobil) | Performance / Accessibility / Best Practices / SEO | 100 / 100 / 100 / 100 |

## Einsatz von KI

Für Code, Design, Tests und Dokumentation habe ich **Claude** (Anthropic) als Hilfe verwendet. Wichtige Prompts:

1. *„Mach mir eine ÖV-Abfahrtstafel mit der transport.opendata.ch API im Stil der orangen LED-Anzeigen an der Haltestelle (Foto), erkläre den Code mit Kommentaren.“*
2. *„Suche über Google Fonts eine bessere Schriftart. Ich will das Design verbessern, damit es weniger vibecodet aussieht.“*
3. *„Schau dir deine Leistung an und korrigiere, wo nötig.“*
4. *„Meinst du, dass es möglich wäre, den Code so zu optimieren, dass es wie deine erste Erklärung funktioniert?“*
5. *„Lösch bitte alles aus dem Code, was für die Artifact-Ansicht gemacht wurde, und suche weiteren Filler-Code.“*
6. *„Mach mir E6 bis E10, Code minimal und einfach halten und kommentieren.“* Danach kamen die Komponenten, die Animationen, die Tests und die Verbesserungen dazu.

Den Code habe ich durchgelesen und kann ihn erklären. Die Kommentare im Code beschreiben jeden Teil.
