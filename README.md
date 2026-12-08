# Trippa

Werbefreier Reiseplaner für Wohnmobilreisen: Karte, Etappen, Übernachtungsplätze und Sehenswürdigkeiten (Must, Should, Could), gemeinsam nutzbar und per KI (Claude Code, Gemini CLI) pflegbar.

Stand: **Phase 2, Fundament**. Datenmodell, Firestore-Anbindung, MCP-Server und Import der Schottland-2027-Reise sind fertig. Die Desktop-App mit Karte folgt in Phase 3.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `shared/` | Datenmodell (Zod), Kategorien mit Farben und Icons, Speicherschicht (Firestore und JSON-Dateien), KML-Export |
| `mcp/` | MCP-Server mit Werkzeugen für KI-Agenten |
| `tools/` | Import der Schottland-2027-Routenkarte, Sicherung, Recherche-Wächter |
| `app/` | Desktop-App (Tauri 2, React, MapLibre), ab Phase 3 |
| `docs/` | Anleitungen |

Daten in Firestore: `trips/{id}` mit den Unterlisten `stages`, `stays`, `pois`. Jeder Eintrag ist ein eigenes Dokument, damit zwei Personen gleichzeitig arbeiten können.

## Loslegen

Voraussetzung: Node.js 22 oder neuer.

```bash
npm install
npm run build
npm test
```

Ohne Firebase speichert alles als JSON in `./data` (gut zum Ausprobieren). Für die zentrale Datenbank: [Firebase einrichten](docs/firebase-einrichtung.md).

### App starten

```bash
npm run app
```

Öffnet die Karte im Browser (`http://localhost:5173`). Zwei Betriebsarten:

- **Lokal** (ohne `app/.env.local`): liest die Reisen aus `./data/*.json`, nur Anzeige. Zum Ausprobieren: `TRIPPA_STORE=file npm run import:schottland -- <schottland-2027.html>`.
- **Firestore** (mit `app/.env.local`, siehe [Schritt 3b](docs/firebase-einrichtung.md#3b-web-app-registrieren-zugangsdaten-für-die-desktop-app)): Google-Login, Daten live aus der zentralen Datenbank.

Plätze aus Searchforsites, Campercontact, park4night und PiNCAMP mit einem Klick übernehmen (Lesezeichen, Tampermonkey-Script oder Browser-Erweiterung): [Plätze übernehmen](docs/plaetze-uebernehmen.md).

Ein Installer (Tauri) folgt in Phase 6; bis dahin läuft die App im Browser über den Entwicklungsserver.

## MCP-Server einbinden

Umgebungsvariablen:

| Variable | Bedeutung |
| --- | --- |
| `TRIPPA_SERVICE_ACCOUNT` | Pfad zur Firebase-Dienstkonto-Datei; wenn gesetzt, wird Firestore genutzt |
| `TRIPPA_DATA_DIR` | Ordner für JSON-Dateien, wenn kein Dienstkonto gesetzt ist (Standard `data`) |
| `TRIPPA_USER` | Name, der bei Änderungen als „geändert von“ gespeichert wird |
| `TRIPPA_STADIA_KEY`, `TRIPPA_HERE_KEY`, `TRIPPA_GOOGLE_KEY` | Schlüssel der Routing-Dienste für `compute_route` (optional, siehe `app/README.md`) |

**Claude Code**

```bash
claude mcp add trippa --scope user \
  -e TRIPPA_SERVICE_ACCOUNT=$HOME/.config/trippa/service-account.json \
  -e TRIPPA_USER=claude-joachim \
  -- node /pfad/zu/trippa/mcp/dist/main.js
```

**Gemini CLI** (`~/.gemini/settings.json`)

```json
{
  "mcpServers": {
    "trippa": {
      "command": "node",
      "args": ["/pfad/zu/trippa/mcp/dist/main.js"],
      "env": {
        "TRIPPA_SERVICE_ACCOUNT": "/Users/…/.config/trippa/service-account.json",
        "TRIPPA_USER": "gemini-joachim"
      }
    }
  }
}
```

Zusammen mit dem [park4night-MCP](https://github.com/JAusD/park4night-mcp) kann die KI Plätze suchen und mit `add_stay` übernehmen.

### Werkzeuge

| Werkzeug | Zweck |
| --- | --- |
| `list_trips`, `get_trip`, `get_item` | Reisen und Einträge lesen (`get_trip` kompakt oder mit `full`) |
| `find_items` | POIs oder Plätze filtern: Priorität, Kategorie, Tag, Hund, Ausstattung, Bewertung, Umkreis, Abschnitt |
| `add_poi`, `update_poi` | Sehenswürdigkeiten anlegen und ändern |
| `add_stay`, `update_stay` | Übernachtungsplätze anlegen und ändern |
| `set_stage`, `update_stage`, `plan_on_stage` | Etappen pflegen, POIs und Nachtplatz zuordnen |
| `delete_item` | Eintrag löschen, Verweise werden mit entfernt |
| `create_trip`, `update_trip` | Reise anlegen (auch mit Vorlage `copyFrom`), Fahrzeugprofile, Abschnitte, Mitglieder, Kategorien ändern |
| `set_section`, `delete_section` | Abschnitt (Zeitraum) anlegen, ändern oder löschen; liegt er vor oder nach der Reise, wird sie länger |
| `export_kml` | KML für Google My Maps |

### Recherche-Wächter

Recherche-Aufträge aus der App (Engstellen, Landesinfo) erledigt Claude von selbst, wenn auf einem Rechner der Wächter läuft: `npm run watcher`. Er beobachtet die Reisen und startet je neuem Auftrag Claude Code (`claude -p`) mit dem trippa-MCP-Server, über das Claude-Abo. Die App schreibt nur Aufträge und liest Antworten, der Abarbeiter ist austauschbar. Einrichtung als Hintergrunddienst auf dem Mac und der Weg zum Betrieb ohne eigenen Rechner: [Recherche-Wächter](docs/recherche-waechter.md).

## Reisen, Abschnitte und Fahrzeugprofile

In der App öffnet **Reisen & Fahrzeuge** (Titelleiste) einen Dialog: Reisen anlegen (wahlweise mit Fahrzeugen, Kategorien und Mitgliedern der offenen Reise), wechseln, umbenennen und löschen.

### Abschnitte

Lange Reisen lassen sich in Abschnitte unterteilen, z. B. Anreise, Länder und Rückreise (`trip.sections`). Ein Abschnitt ist ein Zeitraum (`startDate` bis `endDate`); Etappen gehören über ihr Datum dazu. Ob er vor, zwischen oder nach anderen liegt, ergibt sich aus dem Datum, deshalb gibt es nur **Abschnitt hinzufügen** und **löschen**. Gezählt wird doppelt: **Tag der Reise** und **Tag im Abschnitt**.

Geprüft wird, dass die Abschnitte die Reise ohne Lücken abdecken und sich nicht überlappen. Erlaubt ist genau ein **Übergabetag**: Endet ein Abschnitt an dem Tag, an dem der nächste beginnt (Fähre, Grenzübertritt), zählt der Tag zum späteren Abschnitt und erscheint beim früheren als „Übergabetag → …“. Beide Abschnitte brauchen dafür mindestens zwei Tage; die Reise und „Tag der Reise“ zählen den Tag nur einmal. Mehr als ein Tag Überlappung wird abgelehnt (ältere Daten laden trotzdem und zeigen einen Hinweis).

Liegt ein neuer Abschnitt vor dem Reisebeginn oder nach dem Ende, wird die Reise länger: Für die neuen Tage entstehen leere Etappen, und davor rückt die Zählung „Tag der Reise“ nach hinten (Kalenderdaten, IDs und Routen der Etappen bleiben). Das Formular zeigt vor dem Speichern, was sich ändert. Löscht man einen leeren Abschnitt am Rand, werden seine leeren Tage wieder entfernt. Für KI-Agenten: `set_section`, `delete_section`.

Je Abschnitt lassen sich Länder (`countries`), die Karte (`map`), die Routing-Anbieter (`routeProviders`) und bevorzugte Quellen für Plätze (`staySources`) einstellen; ohne Angabe gilt die Einstellung der Reise.

In der Titelleiste wird zwischen **Gesamte Reise** und einem Abschnitt umgeschaltet (auch über die Überschriften in der Etappenliste). Im Abschnitt zeigen Karte, Listen, Filter und Routen nur ihn: seine Etappen, die dort eingeplanten Ziele und Plätze und zusätzlich noch nicht Eingeplantes in seinem Gebiet. Die erste Etappe startet weiter am Nachtplatz des Vortags, deshalb ändert sich keine Route. Die Wahl bleibt je Reise gespeichert.

Reisen ohne Abschnitte verhalten sich wie bisher; der Umschalter erscheint erst, wenn es Abschnitte gibt.

Jede Reise hat eine Liste von Fahrzeugprofilen (`trip.vehicles`): Maße, Gewichte und Routing-Wünsche, z. B. „WoMo groß, Autobahn bevorzugen“ oder „4x4 klein, auch Offroad“. Eines ist Standard; jede Etappe kann ein anderes wählen (`stage.vehicleId`). Das Routing nutzt das Profil der Etappe:

| Wunsch | Stadia (Valhalla) | HERE | Google |
| --- | --- | --- | --- |
| Autobahn bevorzugen / meiden | `use_highways` 1 / 0,1 | – / `controlledAccessHighway` meiden | – / `avoidHighways` |
| Unbefestigte Wege meiden / auch Offroad | `exclude_unpaved` / `use_tracks` 1 | `dirtRoad` meiden / – | – |
| Maut meiden | `use_tolls` 0 | `tollRoad` | `avoidTolls` |
| Fähren meiden | `use_ferry` 0 | `ferry` | `avoidFerries` |

Alte Reisen mit nur `vehicle` laufen ohne Migration weiter: Beim Lesen entsteht daraus das Profil „standard“, bereits berechnete Routen bleiben aktuell. Die App schreibt `vehicle` weiter als Kopie des Standardprofils, damit ältere Versionen nicht abstürzen.

## Landesinfo

Die Titelleiste hat den Knopf **Länder**: links die Länderliste (die Länder der Reise zuerst), rechts die Hinweise des gewählten Landes, nach Kapiteln geordnet (Notfall, Einreise, Verkehrsregeln, Umweltzonen, Maut, Fähren, Nahverkehr, Wohnmobil, Haustiere, Alltag, Gesundheit). Keine Karte, nur Text mit Quelle.

- **Jeder Hinweis trägt seine Quelle und ein Prüfdatum.** Daraus rechnet die App die Ampel: grün aktuell, gelb Prüfung fällig (letzter Monat der Frist), rot veraltet. Die Fristen je Kapitel stehen in `shared/src/countries.ts` (`TOPIC_MONTHS`), die Hinweise selbst in `shared/src/country-data.ts`. Verbindlich ist immer die verlinkte Quelle.
- **Teilgebiete**: Schottland, England, Wales und Nordirland haben eigene Hinweise (Promillegrenze, Umweltzonen, Fähren). Ohne Auswahl stehen alle da, jeder mit seinem Gebiet; die Auswahl oben rechts schränkt ein.
- **Länder der Reise** werden aus den Etappenpunkten, Plätzen und Zielen berechnet (`@rapideditor/country-coder`, lokal und ohne Serverabfrage) und um die Länder der Abschnitte ergänzt. Nur durchfahrene Länder sind als „Durchfahrt“ gekennzeichnet. Die Liste zeigt nur die Länder der Reise. Mit „+ Land hinzufügen“ kommt ein Land von Hand dazu, das × blendet ein Land aus (`trip.countryChoice`, Schritte `addTripCountry`/`removeTripCountry`); ein ausgeblendetes Land aus der Route lässt sich über dieselbe Auswahl wieder holen.
- **Infokarten** lassen sich einzeln oder alle auf einmal einklappen (bleibt gespeichert). Die Kopfzeile zeigt auch eingeklappt die Ampel, den Gültigkeitsbereich und den Stand der Aufgabe.
- **Gültigkeitsbereich**: Gilt ein Hinweis nur in einem Teilgebiet, nur für bestimmte Fahrzeuge, Monate oder bis zu einem Datum, trägt die Karte ein orangefarbenes Etikett („nur in Schottland“) und einen Rand.
- **Filter**: Standardmäßig erscheinen nur Hinweise, die zum Standardfahrzeug, zu den Haustieren und zur Reisezeit passen (z. B. Tempolimit über 3,5 t, Winterreifen, Bandwurmbehandlung nur für Hunde). Der Haken darüber zeigt wieder alles.
- **Haustiere** pflegt man unter „Reisen & Fahrzeuge“ → Haustiere: Art (Hund, Katze), Name, Rasse, Gewicht (`trip.pets`). Hinweise können nach Art (`appliesTo.species`, `dog`) und Gewicht (`petOverKg`) gelten; passt die eingetragene Rasse zu einem Hinweis (`breeds`, z. B. verbotene Hundetypen), trägt die Karte ein rotes Etikett „betrifft evtl. Rex“. Alte Reisen ohne Tiere nutzen weiter „mit Hund“ am Fahrzeug.
- **Wohnmobil**: Strom (Steckdosen, Adapter, Polarität), Gas (Flaschen tauschen, mieten, Adapter, Autogas-Anschluss) und Trinkwasser je Land.

### Recherche über Claude

Die Länderliste zeigt alle Länder der Reise, auch solche ohne Landesinfo (leerer Kreis). Hinzufügen lässt sich jedes Land Europas. Für ein Land ohne Landesinfo kopiert **Auftrag für Claude kopieren** einen kurzen Auftrag; in Claude Desktop mit dem trippa-MCP-Server eingefügt, ruft Claude `list_country_research` auf (Länder der Reise mit Stand, Fahrzeug, Haustiere, Reisemonate und die ausführliche Anleitung `COUNTRY_RESEARCH_GUIDE` in `shared/src/country-research.ts`), recherchiert alle Kapitel inklusive Haustiere und Wohnmobil mit Quelle und Prüfdatum und speichert mit `save_country_info`. Das Ergebnis liegt in der Reise (`trip.countryInfo`) und ergänzt die mitgelieferten Hinweise; neue Reisen übernehmen es von der offenen Reise. Für Länder mit Landesinfo gibt es **Neu recherchieren lassen …** mit optionaler Frage (`trip.countryRequests`).

### Aufgaben

Hinweise mit Aufgabe (z. B. „ETA beantragen“, „Crit’Air-Plakette bestellen“) sind mit **Aufgabe** markiert und lassen sich direkt auf der Karte abhaken oder als „entfällt für diese Reise“ markieren. Alle Aufgaben der Reise stehen unter **Aufgaben** in der Titelleiste (mit Zahl der offenen), getrennt nach „vor der Reise“ und „unterwegs“; dort kommen auch eigene Aufgaben dazu.

Vorschläge aus der Landesinfo entstehen aus den Ländern und Teilgebieten der Reise und werden erst gespeichert, wenn jemand sie abhakt (`trip.tasks`, mit Verweis auf den Hinweis). Eigene Aufgaben lassen sich löschen, Aufgaben aus der Landesinfo nur als „entfällt“ markieren. Logik in `shared/src/tasks.ts`, Bearbeitungsschritte `setTaskStatus`, `addTask`, `deleteTask` in `shared/src/edit.ts`.

### Reisewarnungen

Die Warnstufen kommen beim Start der App im Hintergrund von zwei amtlichen Quellen: [Auswärtiges Amt (OpenData)](https://www.auswaertiges-amt.de/de/service/opendata/open-data-schnittstelle-736118) und der [GOV.UK Content API](https://content-api.publishing.service.gov.uk/) für die britischen Reisehinweise (Open Government Licence v3.0). Der Abruf verzögert den Start nicht und läuft höchstens alle sechs Stunden; solange er läuft, sagt die Länderseite das. Geht er nicht (kein Netz, keine CORS-Freigabe), bleibt der zwischengespeicherte Stand stehen, mit Hinweis.

Die Nutzungsbedingungen des Auswärtigen Amts erlauben keine gekürzte oder veränderte Wiedergabe. Trippa zeigt deshalb nur Warnstufe und Datum und verlinkt den Volltext.

Im lokalen Modus laufen beide Abrufe über den Entwicklungsserver (`/api/advisory/...` in `app/vite.config.ts`), weil der Browser sie sonst wegen CORS blockiert.

## Parkplätze bei Sehenswürdigkeiten

Die Ortskarte einer Sehenswürdigkeit zeigt „Parkplätze in der Nähe“ aus OpenStreetMap (`amenity=parking`) oder Google Places, mit Entfernung (Luftlinie), Gebühr, Größe und Parkdauer. Auf der Karte erscheinen sie als kleine „P“-Quadrate, ab Ortsnähe (Zoom 11); „Auf der Karte zeigen“ oder ein Klick in der Liste setzt den Ausschnitt.

- **Bewertung** für das Fahrzeug der Etappe des Ziels (sonst das Standardfahrzeug): grün = für Wohnmobile ausgewiesen (`motorhome`, `capacity:motorhome`), blau = keine Beschränkung eingetragen, grau = passt nicht (Höhe oder Länge zu klein, Wohnmobile verboten, Parkhaus oder Tiefgarage ohne Höhenangabe). Private Plätze fehlen, sehr kleine (bis 4 Stellplätze) stehen hinten.
- **Abfrage** bei Bedarf: eine Overpass-Abfrage beim Öffnen eines Ziels, Umkreis 1,5 km (die Ziel-Koordinaten sind teils grob), auf Wunsch 4 km. Gesendet werden nur Koordinaten und Umkreis. Nichts wird gespeichert; das Ergebnis bleibt nur für die Sitzung im Browser.
- **Schalter** „zeigen“ in der Ortskarte: aus = keine Abfrage, keine Marker (gilt für alle Ziele, gespeichert im Browser).
- **Quelle** je Reise und Abschnitt (Reisen & Fahrzeuge → Reise bzw. Abschnitt → „Parkplatzsuche“): *OpenStreetMap, bei Ausfall Google* (Standard, auch für alte Reisen ohne Angabe), *nur OpenStreetMap* oder *nur Google*. Bei „auto“ fragt die App zwei Overpass-Server je 8 Sekunden und dann Google. Nach einer OSM-Suche bietet „Bei Google suchen“ für dieses Ziel eine zweite Meinung an.
- **Google Places** (Nearby Search (New), Typen `parking`, `parking_lot`, `parking_garage`, höchstens 20 Treffer nach Entfernung): gleiche Liste mit Entfernung, Gebühr (aus `parkingOptions`, wenn Google sie kennt) und Öffnungszeiten (Tooltip). Google kennt **keine Höhen- oder Längenbegrenzung**: Parkhäuser gelten als ungeeignet, alle anderen als „keine Beschränkung bekannt“ mit Hinweis; „Wohnmobil-Parkplatz“ nur, wenn es der Name sagt. Kosten: SKU „Nearby Search Enterprise + Atmosphere“, rund 0,04 US-$ je Abfrage, die ersten 1000 im Monat frei (Stand 07.12.2026, `GOOGLE_PARKING_PRICE`). Die App zählt die Google-Abfragen je Monat im Browser und zeigt sie an; Ergebnisse bleiben nur im Speicher der Sitzung (Google erlaubt kein dauerhaftes Speichern).
- **Schlüssel**: derselbe `VITE_GOOGLE_MAPS_KEY` wie für Karte und Routing; im Google-Cloud-Projekt zusätzlich die „Places API (New)“ aktivieren und, falls der Schlüssel auf APIs beschränkt ist, sie dort freigeben. Ohne Schlüssel bleibt es bei OpenStreetMap.
- Code: `shared/src/parking.ts` (Abfrage, Bewertung, `searchParking`), `parkingSourceFor` in `shared/src/sections.ts`, `app/src/parking.tsx` (Laden, Liste).

## Park4Night-Daten

Park4Night hat keine offizielle API, und die Nutzungsbedingungen erlauben kein Kopieren der Datenbank. Trippa speichert pro Platz die ID, den Link und nur die für eure Planung nötigen Merkmale, abgerufen einzeln und bei Bedarf. Kein Massenimport, keine Beschreibungen oder Fotos.
