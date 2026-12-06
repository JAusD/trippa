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
