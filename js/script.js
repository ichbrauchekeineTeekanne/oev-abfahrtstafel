/* ==========================================================
   ÖV-Abfahrtstafel · Modul 291 · Benjamin Densham
   API: https://transport.opendata.ch  (gratis, kein API-Key)
   ========================================================== */

// Basis-URL der API. Alle Anfragen beginnen mit dieser Adresse
const API_URL = 'https://transport.opendata.ch/v1';

// Alle HTML-Elemente, die ich im Script brauche, einmal holen und in Konstanten speichern
const formular       = document.querySelector('#suche');
const eingabe        = document.querySelector('#haltestelle');
const fehlerFeld     = document.querySelector('#haltestelle-fehler');
const typFehler      = document.querySelector('#typ-fehler');
const anzahlSelect   = document.querySelector('#anzahl');
const vorschlaege    = document.querySelector('#vorschlaege');
const standortButton = document.querySelector('#standort');
const statusFeld     = document.querySelector('#status');
const tafelTitel     = document.querySelector('#tafel-titel');
const liste          = document.querySelector('#abfahrten');
const uhr            = document.querySelector('#uhr');
const aktualisiert   = document.querySelector('#aktualisiert');
const verlaufListe   = document.querySelector('#verlauf-liste');
const verlaufLoeschen = document.querySelector('#verlauf-loeschen');
const details        = document.querySelector('#details');
const toast          = document.querySelector('#toast');

// Regulärer Ausdruck für den Haltestellennamen:
// \p{L} = alle Buchstaben (auch ä, ö, ü, é ...), dazu Zahlen, Leerzeichen und , . - ' ( )
// {2,60} = mindestens 2 und höchstens 60 Zeichen. Das "u" am Ende aktiviert Unicode
const HALTESTELLE_REGEX = /^[\p{L}0-9 ,.\-'()]{2,60}$/u;

let aktuelleHaltestelle = null;  // Merkt sich die zuletzt gesuchte Haltestelle (für das Auto-Update)
let updateTimer = null;          // ID vom setInterval, damit ich es wieder stoppen kann
let vorschlagTimer = null;       // Für das Verzögern der Autovervollständigung (Debounce)
let letzteDaten = null;          // Die zuletzt geladenen Rohdaten (für Filter ohne neue Anfrage)
let anfrageNr = 0;               // Zählt die Anfragen, damit eine alte Antwort keine neue überschreibt


/* ==========================================================
   1. VALIDIERUNG DER EINGABEN (K1)
   ========================================================== */

// Prüft das Haltestellen-Feld und gibt true (gültig) oder false (ungültig) zurück
function pruefeHaltestelle() {
  // trim() entfernt Leerzeichen am Anfang und Ende.
  // So wird auch eine Eingabe aus nur Leerzeichen als leer erkannt
  const wert = eingabe.value.trim();
  let meldung = '';

  if (wert === '') {
    meldung = 'Bitte gib eine Haltestelle ein.';
  } else if (wert.length < 2) {
    meldung = 'Der Name ist zu kurz. Bitte mindestens 2 Zeichen eingeben.';
  } else if (!HALTESTELLE_REGEX.test(wert)) {
    meldung = 'Ungültige Zeichen. Erlaubt sind Buchstaben, Zahlen, Leerzeichen und , . - \' ( )';
  }

  // Meldung anzeigen (oder leeren, wenn alles ok ist)
  fehlerFeld.textContent = meldung;
  // aria-invalid sagt dem Screenreader, ob das Feld fehlerhaft ist.
  // Im CSS färbe ich das Feld damit rot oder grün
  eingabe.setAttribute('aria-invalid', meldung ? 'true' : 'false');

  return meldung === '';
}

// Prüft, ob mindestens ein Verkehrsmittel angehakt ist
function pruefeTypen() {
  const gewaehlt = gewaehlteTypen();
  typFehler.textContent = gewaehlt.length === 0 ? 'Wähle mindestens ein Verkehrsmittel aus.' : '';
  return gewaehlt.length > 0;
}

// Gibt ein Array mit den angehakten Typen zurück, z.B. ['tram', 'bus']
function gewaehlteTypen() {
  const boxen = document.querySelectorAll('input[name="typ"]:checked');
  return Array.from(boxen).map(box => box.value);
}

// Echtzeit-Validierung: "input" wird bei jedem getippten Zeichen ausgelöst
eingabe.addEventListener('input', () => {
  // Fehler erst während dem Tippen anzeigen, wenn das Feld schon einmal als falsch markiert war.
  // So wird man nicht schon beim ersten Buchstaben "angeschrien"
  if (eingabe.getAttribute('aria-invalid') === 'true') {
    pruefeHaltestelle();
  }
  ladeVorschlaege(eingabe.value.trim());
});

// "blur" = wenn man das Feld verlässt → dann wird geprüft
eingabe.addEventListener('blur', () => {
  if (eingabe.value !== '') pruefeHaltestelle();
});

// Wenn eine Checkbox geändert wird, sofort prüfen und (falls schon gesucht) neu anzeigen
document.querySelectorAll('input[name="typ"]').forEach(box => {
  box.addEventListener('change', () => {
    // Die Daten sind schon da → nur neu filtern und zeichnen, keine neue Anfrage nötig
    if (pruefeTypen() && letzteDaten) zeichneTafel();
  });
});

// Anzahl geändert → mit den vorhandenen Daten neu zeichnen
anzahlSelect.addEventListener('change', () => {
  if (letzteDaten) zeichneTafel();
});

// Formular absenden
formular.addEventListener('submit', (event) => {
  // Verhindert das normale Absenden (die Seite würde sonst neu laden)
  event.preventDefault();

  const okHaltestelle = pruefeHaltestelle();
  const okTypen = pruefeTypen();

  // Wenn etwas falsch ist: Fokus auf das Feld setzen, damit man es direkt korrigieren kann
  if (!okHaltestelle) { eingabe.focus(); return; }
  if (!okTypen) return;

  ladeAbfahrten(eingabe.value.trim());
});


/* ==========================================================
   2. DATEN VON DER API ANFORDERN (K3)
   ========================================================== */

// Lädt die Abfahrten einer Haltestelle und zeigt sie an.
// async = die Funktion arbeitet asynchron, die Seite friert also nicht ein, während man wartet.
// still = true bei der automatischen Aktualisierung: dann keine Lade-Meldung (sonst springt die Seite)
async function ladeAbfahrten(haltestelle, still = false) {
  aktuelleHaltestelle = haltestelle;
  if (!still) {
    zeigeStatus('Abfahrten werden geladen …', 'laden');
    zeigeLadeanzeige();   // "LÄDT..." mit blinkenden Punkten in der Tafel
  }

  // Jede Anfrage bekommt eine Nummer. Kommt die Antwort an und es wurde inzwischen
  // eine neuere Anfrage gestartet, wird die alte Antwort ignoriert
  const nr = ++anfrageNr;

  // SCHRITT 1: URL bauen
  // URLSearchParams setzt = und & und kodiert Sonderzeichen ("Basel, Aeschenplatz" → "Basel%2C+Aeschenplatz").
  // Ich hole immer 60 Abfahrten und filtere danach selber, so braucht ein Filterwechsel keine neue Anfrage
  const parameter = new URLSearchParams({ station: haltestelle, limit: 60 });
  const url = `${API_URL}/stationboard?${parameter}`;
  // Ergebnis z.B.: https://transport.opendata.ch/v1/stationboard?station=Liestal&limit=60

  let daten;
  try {
    // SCHRITT 2: Anfrage mit fetch schicken (das ist ein GET) und auf die Antwort warten.
    // AbortSignal.timeout: Kommt nach 10 Sekunden keine Antwort, wird die Anfrage abgebrochen
    const antwort = await fetch(url, { signal: AbortSignal.timeout(10000) });

    // SCHRITT 3: Statuscode prüfen. antwort.ok ist nur bei 200–299 true
    if (!antwort.ok) {
      throw new Error(`Der ÖV-Dienst hat einen Fehler gemeldet (Status ${antwort.status}).`);
    }

    // SCHRITT 4: Den JSON-Text in ein JavaScript-Objekt umwandeln
    daten = await antwort.json();

    // SCHRITT 5: Prüfen, ob in der Antwort das drin ist, was ich brauche
    if (!Array.isArray(daten.stationboard)) {
      throw new Error('Die Antwort enthält keine Abfahrten.');
    }
    if (!daten.station || !daten.station.name) {
      throw new Error(`Die Haltestelle "${haltestelle}" wurde nicht gefunden. Wähle einen Vorschlag aus der Liste.`);
    }
  } catch (fehler) {
    // Jeder Fehler aus Schritt 2 bis 5 landet hier
    if (nr !== anfrageNr) return;  // veraltete Anfrage → ignorieren
    zeigeLadefehler(verstaendlicheMeldung(fehler), still);
    return;
  }

  if (nr !== anfrageNr) return;  // veraltete Antwort → ignorieren

  // SCHRITT 6: Daten speichern, aufbereiten und anzeigen
  zeigeStatus('');  // Statusmeldung wieder ausblenden
  letzteDaten = daten;
  tafelTitel.textContent = daten.station.name;
  if (!still) speichereVerlauf(daten.station.name);
  zeichneTafel();
  aktualisiert.textContent = 'Stand ' + formatiereZeit(new Date());

  // SCHRITT 7: In 30 Sekunden wieder ab Schritt 2 (automatische Aktualisierung)
  starteAutoUpdate();
}

// Macht aus einem technischen Fehler eine Meldung, die man versteht
function verstaendlicheMeldung(fehler) {
  // Abbruch nach 10 Sekunden (siehe Schritt 2)
  if (fehler.name === 'TimeoutError') return 'Der ÖV-Dienst antwortet nicht. Versuche es nochmals.';
  // fetch wirft einen TypeError, wenn gar keine Verbindung möglich ist (offline, Server weg)
  if (fehler instanceof TypeError) return 'Keine Verbindung zum ÖV-Dienst. Bist du online?';
  // antwort.json() wirft einen SyntaxError, wenn der Server kein gültiges JSON schickt
  if (fehler instanceof SyntaxError) return 'Der ÖV-Dienst hat ungültige Daten geschickt.';
  // Alle anderen Fehler haben wir oben selber mit einer verständlichen Meldung geworfen
  return fehler.message;
}

// Zeigt einen Fehler beim Laden der Abfahrten an
function zeigeLadefehler(meldung, still) {
  if (still && letzteDaten) {
    // Automatische Aktualisierung fehlgeschlagen → alte Daten stehen lassen und nur informieren
    zeigeStatus(`${meldung} Die Tafel zeigt den letzten Stand.`, 'fehler-box');
    return;
  }
  // Sonst: Meldung anzeigen und die Tafel leeren
  zeigeStatus(meldung, 'fehler-box');
  letzteDaten = null;
  aktuelleHaltestelle = null;
  clearInterval(updateTimer);   // keine Auto-Aktualisierung für eine falsche Haltestelle
  tafelTitel.textContent = 'Keine Haltestelle gewählt';
  liste.innerHTML = '';
  liste.append(leereZeile('KEINE DATEN'));
}

// Filtert, sortiert und zeichnet die zuletzt geladenen Daten neu
function zeichneTafel() {
  const abfahrten = bereiteAuf(letzteDaten.stationboard, gewaehlteTypen(),
                               Number(anzahlSelect.value), letzteDaten.station.name);
  zeigeAbfahrten(abfahrten);
}

// Autovervollständigung: schlägt beim Tippen passende Haltestellen vor
function ladeVorschlaege(text) {
  // Debounce: erst 300 ms nach dem letzten Tastendruck anfragen,
  // sonst würde bei jedem Buchstaben eine Anfrage geschickt
  clearTimeout(vorschlagTimer);
  if (text.length < 2) return;

  vorschlagTimer = setTimeout(async () => {
    try {
      // Gleicher Ablauf wie bei den Abfahrten: URL bauen → fetch → JSON lesen
      const parameter = new URLSearchParams({ query: text, type: 'station' });
      const antwort = await fetch(`${API_URL}/locations?${parameter}`);
      const daten = await antwort.json();
      vorschlaege.innerHTML = '';
      // Nur Einträge mit Namen nehmen, maximal 8 Vorschläge
      (daten.stations || [])
        .filter(s => s.name)
        .slice(0, 8)
        .forEach(s => {
          const option = document.createElement('option');
          option.value = s.name;
          vorschlaege.append(option);
        });
    } catch {
      // Fehler bei den Vorschlägen sind nicht schlimm, man kann trotzdem suchen → ignorieren
    }
  }, 300);
}

// Standort-Button: Haltestelle in der Nähe suchen (Geolocation-API vom Browser)
standortButton.addEventListener('click', () => {
  if (!('geolocation' in navigator)) {
    zeigeStatus('Dein Browser unterstützt keine Standortabfrage.', 'fehler-box');
    return;
  }
  zeigeStatus('Standort wird ermittelt …', 'laden');

  navigator.geolocation.getCurrentPosition(async (position) => {
    try {
      // Bei dieser API ist x = Breitengrad und y = Längengrad
      const parameter = new URLSearchParams({
        x: position.coords.latitude,
        y: position.coords.longitude,
        type: 'station'
      });
      const antwort = await fetch(`${API_URL}/locations?${parameter}`);
      if (!antwort.ok) throw new Error(`Der ÖV-Dienst hat einen Fehler gemeldet (Status ${antwort.status}).`);
      const daten = await antwort.json();
      // Die nächste Haltestelle, die einen Namen hat
      const naechste = (daten.stations || []).find(s => s.name);
      if (!naechste) throw new Error('Keine Haltestelle in deiner Nähe gefunden.');

      eingabe.value = naechste.name;
      pruefeHaltestelle();
      ladeAbfahrten(naechste.name);
    } catch (fehler) {
      zeigeStatus(verstaendlicheMeldung(fehler), 'fehler-box');
    }
  }, () => {
    // Wird aufgerufen, wenn der Benutzer den Standort nicht freigibt
    zeigeStatus('Standort nicht freigegeben. Gib die Haltestelle bitte von Hand ein.', 'fehler-box');
  });
});


/* ==========================================================
   3. DATEN AUFBEREITEN (K4)
   ========================================================== */

// Ordnet die Kategorie aus der API einem meiner Filter zu.
// Mit echten Daten getestet (Basel, Liestal, Bern, Zürich): Tram = "T", Bus = "B"
function typVon(kategorie) {
  if (kategorie === 'T') return 'tram';
  if (kategorie === 'B') return 'bus';
  return 'zug';  // alles andere (S, IR, IC, EC ...) zähle ich zu den Zügen
}

// Bestimmt die Linienbezeichnung, die auf der Tafel steht
function linieVon(eintrag) {
  const typ = typVon(eintrag.category);
  const nummer = eintrag.number || '';

  // Tram und Bus: nur die Nummer (z.B. "34"), wie auf der echten Anzeige
  if (typ !== 'zug') return nummer || eintrag.category;
  // Zug: Kategorie + Liniennummer (z.B. "S3", "IR27").
  // Ist die Nummer lang, ist es eine Zugnummer und keine Linie → nur die Kategorie zeigen
  return nummer.length <= 3 ? eintrag.category + nummer : eintrag.category;
}

// Wie an der echten Tafel: Liegt das Ziel im gleichen Ort, wird der Ortsname weggelassen.
// Beispiel an der Haltestelle "Riehen, Bahnhof": "Riehen, Habermatten" → "Habermatten"
function kuerzeZiel(ziel, ort) {
  if (!ziel) return '?';
  const prefix = ort + ', ';
  return ziel.startsWith(prefix) ? ziel.slice(prefix.length) : ziel;
}

// Nimmt die Rohdaten der API und macht daraus eine saubere Liste für die Anzeige
function bereiteAuf(rohdaten, typen, anzahl, stationsName) {
  const jetzt = Date.now();
  // Ort der Haltestelle herausfinden: "Riehen, Bahnhof" → "Riehen"
  const ort = stationsName.split(',')[0].trim();

  return rohdaten
    // map: Jeden Eintrag in ein eigenes, einfaches Objekt umwandeln.
    // So brauche ich nur noch die Felder, die ich wirklich anzeige
    .map(eintrag => {
      // Wenn es eine Prognose gibt (Echtzeit), nehme ich diese, sonst die Fahrplanzeit
      const prognose = eintrag.stop.prognosis && eintrag.stop.prognosis.departure;
      const zeit = new Date(prognose || eintrag.stop.departure);

      return {
        typ: typVon(eintrag.category),
        linie: linieVon(eintrag),
        ziel: kuerzeZiel(eintrag.to, ort),
        zeit: zeit,
        // Minuten bis zur Abfahrt (abgerundet)
        minuten: Math.floor((zeit - jetzt) / 60000),
        verspaetung: eintrag.stop.delay || 0,
        // Für das Detail-Fenster (Modal)
        plan: new Date(eintrag.stop.departure),
        kante: eintrag.stop.platform,
        betreiber: eintrag.operator
      };
    })
    // filter: Nur die angehakten Verkehrsmittel und keine Abfahrten, die schon weg sind
    .filter(a => typen.includes(a.typ) && a.minuten >= 0)
    // sort: Nach Abfahrtszeit sortieren, die nächste zuerst (aufsteigend).
    // Nötig, weil sich mit Verspätungen die Reihenfolge ändern kann
    .sort((a, b) => a.zeit - b.zeit)
    // slice: Nur so viele behalten, wie im Select gewählt wurden
    .slice(0, anzahl);
}


/* ==========================================================
   4. ANZEIGEN AUF DER LED-TAFEL (K4)
   ========================================================== */

function zeigeAbfahrten(abfahrten) {
  liste.innerHTML = '';  // alte Einträge löschen

  // Fallunterscheidung: keine Abfahrten gefunden
  if (abfahrten.length === 0) {
    liste.append(leereZeile('KEINE ABFAHRTEN'));
    return;
  }

  // Schleife: für jede Abfahrt eine Zeile (<li>) erstellen.
  // forEach statt for...of, weil ich die Nummer (nr) für die Animation brauche
  abfahrten.forEach((a, nr) => {
    const li = document.createElement('li');
    li.className = 'neu';
    li.style.setProperty('--nr', nr);   // Zeile 0 erscheint sofort, Zeile 1 etwas später usw.

    // Die Zeile ist ein Button: Klick öffnet die Details (Modal)
    const zeile = document.createElement('button');
    zeile.type = 'button';
    zeile.className = 'tafel-zeile zeile-btn';
    zeile.addEventListener('click', () => oeffneDetails(a));

    // Spalte 1: Linie
    const linie = document.createElement('span');
    linie.textContent = a.linie;

    // Spalte 2: Ziel
    const ziel = document.createElement('span');
    ziel.className = 'ziel';
    ziel.textContent = a.ziel;
    ziel.title = a.ziel;  // Ganzer Name als Tooltip, falls er abgeschnitten wird

    // Spalte 3: Abfahrt
    const zeit = document.createElement('span');
    zeit.className = 'zeit';

    if (a.minuten === 0) {
      // Fährt jetzt ab → blinkendes Symbol (wie an der Haltestelle)
      zeit.innerHTML = '<span class="jetzt" aria-hidden="true">●</span>';
    } else if (a.minuten < 60) {
      // Unter einer Stunde → "X Min" wie auf dem Foto
      zeit.textContent = `${a.minuten} Min`;
    } else {
      // Ab einer Stunde → die Uhrzeit, z.B. "10:45"
      zeit.textContent = formatiereZeit(a.zeit);
    }

    // Verspätung klein in Gelb anzeigen, z.B. "+3"
    if (a.verspaetung > 0) {
      const v = document.createElement('span');
      v.className = 'verspaetung';
      v.textContent = `+${a.verspaetung}`;
      zeit.append(v);
    }

    // Die sichtbaren Spalten werden vom Screenreader übersprungen (aria-hidden) ...
    [linie, ziel, zeit].forEach(el => el.setAttribute('aria-hidden', 'true'));

    // ... stattdessen wird ein ganzer Satz vorgelesen, z.B. "Linie 34 nach Habermatten, in 8 Minuten"
    const vorlesen = document.createElement('span');
    vorlesen.className = 'sr-only';
    vorlesen.textContent = `Linie ${a.linie} nach ${a.ziel}, ` +
      (a.minuten === 0 ? 'fährt jetzt ab' : a.minuten < 60 ? `in ${a.minuten} Minuten` : `um ${formatiereZeit(a.zeit)}`) +
      (a.verspaetung > 0 ? `, ${a.verspaetung} Minuten Verspätung` : '');

    zeile.append(linie, ziel, zeit, vorlesen);
    li.append(zeile);
    liste.append(li);
  });
}

// Erstellt eine einzelne Textzeile in der Tafel (z.B. "KEINE DATEN")
function leereZeile(text) {
  const li = document.createElement('li');
  li.className = 'leer';
  li.textContent = text;
  return li;
}

// Ladeanzeige: "LÄDT" und drei Punkte, die im CSS nacheinander blinken
function zeigeLadeanzeige() {
  liste.innerHTML = '';
  const li = leereZeile('LÄDT');
  li.classList.add('laedt');
  li.insertAdjacentHTML('beforeend', '<span>.</span><span>.</span><span>.</span>');
  liste.append(li);
}


/* ==========================================================
   KOMPONENTEN: MODAL, TOOLTIP, TOAST (E6 / E8)
   ========================================================== */

// MODAL öffnen: Felder mit den Daten der Abfahrt füllen und anzeigen
function oeffneDetails(a) {
  document.querySelector('#details-titel').textContent = `${a.linie} ${a.ziel}`;
  document.querySelector('#d-plan').textContent = formatiereZeit(a.plan);
  document.querySelector('#d-echt').textContent = formatiereZeit(a.zeit) + (a.verspaetung > 0 ? ` (+${a.verspaetung} Min.)` : '');
  document.querySelector('#d-kante').textContent = a.kante || 'keine Angabe';
  document.querySelector('#d-betreiber').textContent = a.betreiber || 'keine Angabe';
  details.showModal();   // öffnet das Modal und sperrt den Rest der Seite
}

// MODAL schliessen: zuerst die Ausblend-Animation abspielen, danach wirklich schliessen
function schliesseDetails() {
  // Bei "Bewegung reduzieren" gibt es keine Animation, also auch kein "animationend".
  // Dann sofort schliessen, sonst bliebe das Fenster offen (Fehler aus dem Test gefunden)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    details.close();
    return;
  }
  details.classList.add('schliesst');
  details.addEventListener('animationend', () => {
    details.classList.remove('schliesst');
    details.close();
  }, { once: true });   // once: Der Listener wird nach einem Mal automatisch entfernt
}

// Schliessen mit dem Button
document.querySelector('#details-zu').addEventListener('click', schliesseDetails);

// Schliessen mit Esc: Der Browser löst "cancel" aus. Ich stoppe das sofortige Schliessen,
// damit auch hier die Animation läuft
details.addEventListener('cancel', (event) => {
  event.preventDefault();
  schliesseDetails();
});

// Schliessen mit Klick auf den dunklen Hintergrund (dann ist das Ziel das dialog-Element selbst)
details.addEventListener('click', (event) => {
  if (event.target === details) schliesseDetails();
});

// TOOLTIP: Mit Esc ausblenden (wichtig für Tastatur-Benutzer, WCAG 1.4.13)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    document.querySelectorAll('.tooltip-box').forEach(box => box.classList.add('zu'));
  }
});
// Wieder erlauben, sobald man mit der Maus oder dem Fokus weggeht
document.querySelectorAll('.tooltip-box').forEach(box => {
  box.addEventListener('mouseleave', () => box.classList.remove('zu'));
  box.addEventListener('focusout', () => box.classList.remove('zu'));
});

// TOAST: kurze Meldung anzeigen, die nach 3 Sekunden wieder verschwindet
let toastTimer = null;
function zeigeToast(text) {
  toast.textContent = text;
  toast.classList.add('sichtbar');
  clearTimeout(toastTimer);   // läuft schon eine Meldung, deren Timer zurücksetzen
  toastTimer = setTimeout(() => toast.classList.remove('sichtbar'), 3000);
}


/* ==========================================================
   5. HILFSFUNKTIONEN
   ========================================================== */

// Zeigt eine Statusmeldung an. "art" ist die CSS-Klasse (laden / fehler-box)
function zeigeStatus(text, art = '') {
  statusFeld.textContent = text;
  statusFeld.className = art;
}

// Formatiert eine Zeit als "HH:MM" im Schweizer Format
function formatiereZeit(datum) {
  return datum.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
}

// Alle 30 Sekunden die Tafel automatisch neu laden
function starteAutoUpdate() {
  clearInterval(updateTimer);  // alten Timer stoppen, sonst laufen mehrere gleichzeitig
  updateTimer = setInterval(() => {
    // Nur aktualisieren, wenn der Tab sichtbar ist (spart Anfragen)
    if (document.visibilityState === 'visible' && aktuelleHaltestelle) {
      ladeAbfahrten(aktuelleHaltestelle, true);
    }
  }, 30000);
}

// Kommt man nach einer Weile zum Tab zurück, sofort aktualisieren statt bis zu 30 s zu warten
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && aktuelleHaltestelle) {
    ladeAbfahrten(aktuelleHaltestelle, true);
  }
});

// Uhr oben rechts in der Tafel, jede Sekunde aktualisieren
function aktualisiereUhr() {
  uhr.textContent = formatiereZeit(new Date());
}
setInterval(aktualisiereUhr, 1000);
aktualisiereUhr();


/* ==========================================================
   6. VERLAUF MIT LOCALSTORAGE
   ========================================================== */

// Liest den Verlauf aus dem localStorage. try/catch, weil localStorage
// im privaten Modus blockiert sein kann
function leseVerlauf() {
  try {
    return JSON.parse(localStorage.getItem('oev-verlauf')) || [];
  } catch {
    return [];
  }
}

function speichereVerlauf(name) {
  // Den Namen an den Anfang setzen, Duplikate entfernen und max. 5 behalten
  // (Sucht man eine Haltestelle nochmals, rutscht sie nach vorne = Eintrag ändern)
  const verlauf = [name, ...leseVerlauf().filter(n => n !== name)].slice(0, 5);
  // localStorage kann nur Text speichern → schreibeVerlauf wandelt das Array mit JSON.stringify um
  schreibeVerlauf(verlauf);
}

// Speichert ein Array als Verlauf (wird von speichern, entfernen und löschen gebraucht)
function schreibeVerlauf(verlauf) {
  try {
    localStorage.setItem('oev-verlauf', JSON.stringify(verlauf));
  } catch { /* localStorage blockiert → dann eben ohne Verlauf */ }
  zeigeVerlauf();
}

// Einen Eintrag entfernen: alle behalten ausser diesem Namen
function entferneAusVerlauf(name) {
  schreibeVerlauf(leseVerlauf().filter(n => n !== name));
  zeigeToast(`„${name}“ entfernt`);
}

// Ganzen Verlauf löschen: der Eintrag wird komplett aus dem localStorage entfernt
verlaufLoeschen.addEventListener('click', () => {
  try { localStorage.removeItem('oev-verlauf'); } catch { /* nichts zu tun */ }
  zeigeVerlauf();
  zeigeToast('Verlauf gelöscht');
});

function zeigeVerlauf() {
  verlaufListe.innerHTML = '';
  const verlauf = leseVerlauf();
  verlaufLoeschen.hidden = verlauf.length === 0;   // "Alle löschen" nur zeigen, wenn es etwas gibt
  verlauf.forEach(name => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    // Klick auf einen Verlaufseintrag → diese Haltestelle direkt laden
    button.addEventListener('click', () => {
      eingabe.value = name;
      pruefeHaltestelle();
      ladeAbfahrten(name);
    });
    // Kleiner ×-Button zum Entfernen von diesem einen Eintrag
    const weg = document.createElement('button');
    weg.type = 'button';
    weg.className = 'entfernen';
    weg.textContent = '×';
    weg.setAttribute('aria-label', `${name} aus dem Verlauf entfernen`);
    weg.addEventListener('click', () => entferneAusVerlauf(name));

    li.append(button, weg);
    verlaufListe.append(li);
  });
}


/* ==========================================================
   START
   ========================================================== */
zeigeVerlauf();
liste.append(leereZeile('HALTESTELLE EINGEBEN'));

// Wenn schon einmal gesucht wurde, die letzte Haltestelle direkt laden
const letzte = leseVerlauf()[0];
if (letzte) {
  eingabe.value = letzte;
  ladeAbfahrten(letzte);
}
