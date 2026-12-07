# Desktop-App (Phase 3)

React 19 + MapLibre GL + Firebase Web-SDK, gebaut mit Vite. Start aus dem Hauptordner: `npm run app`.

- **Ansicht** nach dem Vorbild der Schottland-2027-Karte: Tabs Etappen / Sehenswert / Übernachten, Filter-Chips (ein Tipp bei „alle an“ zeigt nur diese Kategorie), Listen nach Region, Ortskarten mit Hund, Ausstattung, Größenhinweis und Links.
- **Marker**: Sehenswürdigkeiten als Kreise (Größe = Must/Should/Could, Farbe + Lucide-Icon = Kategorie), Plätze als Rauten (Farbe + Icon = Typ), geplante Nächte als grüne Quadrate mit Tageszahl (orange bei Hinweis).
- **Karten**: Google (mit `VITE_GOOGLE_MAPS_KEY`, Map Tiles API), OpenStreetMap (OpenFreeMap), OSM hell, Topografisch.
- **Daten**: `src/data.ts` – Firestore live über `onSnapshot` oder lokal über `/api/trips` (Vite-Middleware in `vite.config.ts`, liest `../data`).

## Bearbeiten (Phase 4)

- **Neu:** „+ Neue Sehenswürdigkeit“ bzw. „+ Neuer Platz“, dann in die Karte klicken (Esc bricht ab). Koordinaten oder ein Google-Maps-Link lassen sich auch einfügen.
- **Ändern:** in jeder Ortskarte „Bearbeiten“. Position verschieben mit „Karte“ und neuem Klick.
- **Schnell zuordnen:** in der Ortskarte einer Sehenswürdigkeit „Einplanen: Tag …“, bei einem Platz „Als Nacht für: Tag …“.
- **Etappen:** „+ Etappe anhängen“; im Formular Titel, Datum, km, Nachtplatz (nach Entfernung sortiert) und Ziele mit Reihenfolge.
- **Löschen:** im Formular, mit Rückfrage. Verweise aus Etappen werden mit entfernt.

Die Bearbeitungslogik steckt in `shared/src/edit.ts` (gleich für App und Tests), gespeichert wird über `src/write.ts`: Firestore als Batch, lokal über `PUT`/`DELETE /api/trips/...` des Entwicklungsservers, der jeden Eintrag noch einmal gegen das Datenmodell prüft.

Das Installationspaket (Tauri) folgt in Phase 6.

## Routing (Phase 5)

Echte Straßenrouten mit den Fahrzeugmaßen (Höhe, Länge inkl. Fahrradträger, Breite, Gewicht). Bei offener Seitenleiste stehen die Einstellungen im Tab „Etappen“ (über der Liste bzw. unter der Etappenkarte), bei geschlossener Leiste als Overlay „Route“ unten rechts, verschiebbar wie der Filter.

- **Varianten:** je Anbieter mit zulässigem Gesamtgewicht (durchgezogen) und mit Leichtgewicht (gestrichelt, Standard 3,5 t, sonst `vehicle.lightWeightT`). Rot = Stadia Maps (OpenStreetMap, Valhalla-Lkw-Profil), Blau = HERE (kommerzielle Lkw-Daten; bis 3,5 t als Pkw mit Maßen gerechnet), Lila = Google (nur Pkw ohne Fahrzeugmaße, als Vergleich). Jede Variante lässt sich ein- und ausblenden, die Linien liegen leicht versetzt nebeneinander.
- **Berechnen:** „Tag N berechnen“ bei ausgewählter Etappe oder „Alle Etappen berechnen“. Gerechnet wird vom Nachtplatz des Vortags über die eingeplanten Ziele (in ihrer Reihenfolge) zum Nachtplatz. Die gezeichnete Skizze wird nicht angefahren; sie erscheint grau gepunktet, wenn „Skizze“ an ist, sonst nur bei Etappen ohne Route.
- **Vergleich:** Bei ausgewählter Etappe stehen km, Fahrzeit und Hinweise je Variante in der Tabelle, darunter die Teilstrecken (Start → Ziel → … → Nachtplatz) der angeklickten Variante. Ohne Auswahl zeigt die Tabelle die Summe der Reise je Variante. „veraltet“ heißt: Start, Ziel, Ziele oder Fahrzeug haben sich seitdem geändert.
- **Engstellen:** Orange markiert sind Abschnitte der 3,5-t-Route, die die 4,4-t-Route desselben Anbieters meidet (mehr als 250 m entfernt, ab 0,5 km Länge). Dort gilt meist eine Gewichts-, Höhen- oder Lkw-Beschränkung. Die Dienste liefern den genauen Grund nicht mit. Abschalten mit dem Chip „Engstellen“.
- **Engstelle prüfen:** Ein Klick auf eine Engstelle (in der Karte oder in der Liste „Engstellen Tag N“) öffnet sie. Die App fragt dann einmal OpenStreetMap (Overpass) nach Gewichts-, Höhen-, Längen- und Breitengrenzen sowie Lkw-Verboten entlang des Abschnitts und zeigt, was euer Fahrzeug betrifft. Gesendet werden nur die Koordinaten des Abschnitts. HERE-Abweichungen kommen oft von aktuellen Sperrungen, die nicht in OSM stehen.
- **KI-Recherche:** „KI-Recherche anfordern“ legt an der Etappe einen Auftrag an (`Stage.pinchChecks`: Anfang, Mitte und Ende des Abschnitts, Straßennamen, OSM-Befund, optionale Frage). Claude erledigt ihn über den MCP-Server: von selbst, wenn der [Recherche-Wächter](../docs/recherche-waechter.md) läuft, sonst angestoßen in Claude Desktop über „+“ → trippa → „Engstellen recherchieren“ (MCP-Vorlage `engstellen_recherchieren`) oder mit dem Satz, den „Auftrag für Claude kopieren“ in die Zwischenablage legt (`list_pinch_checks`, `answer_pinch_check`). Nach einem Update `npm run build` ausführen und Claude Desktop neu starten, damit Werkzeuge und Vorlage erscheinen. Die Antwort mit Ursache, Gültigkeit und Quellen erscheint dann an der Engstelle. Der Punkt in der Karte zeigt den Stand: orange = ohne Auftrag, blau = offen, grün = erledigt.
- **Maut:** HERE rechnet die Maut mit (Gewicht und Maße zählen, über 3,5 t gelten oft andere Tarife). Die Spalte „Maut“ zeigt je Etappe, je Teilstrecke und für die Reise den günstigsten Tarif je Mautstelle in Euro, ohne Vignetten; „+V“ heißt, dass eine Vignette nötig ist (Liste unter „Reise gesamt“, einmal je Reise). Die Reisesumme erscheint nur, wenn alle Etappen der Variante berechnet sind. Jede Mautabfrage zählt bei HERE als zusätzliche Transaktion.
- **Speichern:** Stadia-Routen landen an der Etappe (`Stage.routes`); die Variante mit Gesamtgewicht setzt auch km und Fahrzeit. HERE- und Google-Routen bleiben nur im Browser und werden nach 30 Tagen verworfen, weil beide Anbieter kein dauerhaftes Speichern erlauben (HERE-Bedingungen Abschnitt 8, Google EEA-Bedingungen B.20.2). Von Google werden keine Wegbeschreibungen abgefragt.
- **Schlüssel** in `app/.env.local`: `VITE_STADIA_KEY` (auf localhost geht Stadia auch ohne) und `VITE_HERE_KEY`. Google nutzt `VITE_GOOGLE_MAPS_KEY`; dafür muss in der Google Cloud zusätzlich die Routes API freigeschaltet sein. Beide Gratispläne sind nur für nichtkommerzielle Nutzung.

Der MCP-Server rechnet dieselben Routen mit `compute_route` (Schlüssel `TRIPPA_STADIA_KEY`, `TRIPPA_HERE_KEY`, `TRIPPA_GOOGLE_KEY`). Die Logik steht in `shared/src/routing.ts`.
