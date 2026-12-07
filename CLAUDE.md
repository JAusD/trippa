# Hinweise für KI-Agenten

- Sprache für Texte, Kommentare und Commits: Deutsch.
- Monorepo mit npm-Workspaces: `shared` (Datenmodell, Speicher), `mcp` (MCP-Server), `tools` (Import, Sicherung), später `app` (Tauri 2 + React + MapLibre).
- Das Datenmodell steht nur in `shared/src/schema.ts`. Neue Felder dort ergänzen, nie parallel in App oder MCP definieren.
- Bearbeitungsschritte (anlegen, einplanen, Nacht setzen, löschen mit Verweisen) stehen in `shared/src/edit.ts`; die App nutzt sie, neue Logik dort ergänzen.
- Abschnitte einer Reise sind Zeiträume (`startDate`/`endDate`); Zuordnung, Tag im Abschnitt, Prüfung auf Lücken und Überlappungen (erlaubt ist ein Übergabetag: Ende des einen = Beginn des nächsten, er zählt zum späteren Abschnitt), Ausschnitt und Einstellungen je Abschnitt stehen in `shared/src/sections.ts`, Anlegen und Löschen in `edit.ts` (`putSection`, `deleteSection`). Die App zeigt entweder die ganze Reise oder den Ausschnitt eines Abschnitts (`sectionView`); bearbeitet wird immer das volle Bündel.
- Landesinfo (Länder, Hinweise, Ampel) steht in `shared/src/countries.ts`, die geprüften Hinweise in `shared/src/country-data.ts`, die Länderableitung in `shared/src/country-geo.ts`, der Abruf der Reisewarnungen in `shared/src/advisory.ts`. Jeder Hinweis braucht mindestens eine Quelle und ein Prüfdatum; nie Hinweise ohne Quelle ergänzen und nie Texte des Auswärtigen Amts gekürzt wiedergeben. Von Claude recherchierte Landesinfos stehen in `trip.countryInfo` (MCP `list_country_research`/`save_country_info`, Anleitung in `shared/src/country-research.ts`, Zusammenführung mit den mitgelieferten über `countryFor`). Haustiere der Reise stehen in `trip.pets` (Bearbeitung `putPet`/`deletePet`, Lesen über `tripPets`, Filter über `tripNoteFilter`). Hinweise mit Handlungsbedarf bekommen `todo`; daraus speist sich die Aufgabenliste der Reise (`shared/src/tasks.ts`, gespeichert in `trip.tasks`).
- Jede Änderung an Daten läuft über ein Zod-Schema (`applyPatch` bzw. `X.parse`) und setzt `updatedAt` und `updatedBy`.
- Tests: `npm test` (Node-Testrunner mit tsx). Vor jedem Commit `npm run build && npm test`.
- Nie Dienstkonto-Dateien, `.env` oder Reisedaten aus `data/` committen. Das Repository ist öffentlich.
- Park4Night: keine Massenabfragen, keine Beschreibungstexte oder Fotos übernehmen; nur ID, Link und Planungsmerkmale.
- Darstellung orientiert sich an der Schottland-2027-Karte: Must/Should/Could als Markergröße, Kategorie als Farbe plus Icon (Lucide), Plätze als Rauten mit Typfarbe.
