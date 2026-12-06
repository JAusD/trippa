# Desktop-App (Phase 3)

React 19 + MapLibre GL + Firebase Web-SDK, gebaut mit Vite. Start aus dem Hauptordner: `npm run app`.

- **Ansicht** nach dem Vorbild der Schottland-2027-Karte: Tabs Etappen / Sehenswert / Übernachten, Filter-Chips (ein Tipp bei „alle an“ zeigt nur diese Kategorie), Listen nach Region, Ortskarten mit Hund, Ausstattung, Größenhinweis und Links.
- **Marker**: Sehenswürdigkeiten als Kreise (Größe = Must/Should/Could, Farbe + Lucide-Icon = Kategorie), Plätze als Rauten (Farbe + Icon = Typ), geplante Nächte als grüne Quadrate mit Tageszahl (orange bei Hinweis).
- **Karten**: Google (mit `VITE_GOOGLE_MAPS_KEY`, Map Tiles API), OpenStreetMap (OpenFreeMap), OSM hell, Topografisch.
- **Daten**: `src/data.ts` – Firestore live über `onSnapshot` oder lokal über `/api/trips` (Vite-Middleware in `vite.config.ts`, liest `../data`).

Bearbeiten in der App folgt in Phase 4, das Installationspaket (Tauri) in Phase 6.
