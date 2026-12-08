# Plätze aus Stellplatz-Portalen übernehmen

Plätze aus **Searchforsites**, **Campercontact**, **park4night** und **PiNCAMP** lassen sich mit einem Klick in Trippa übernehmen. Einrichtung in der App: „Reisen & Fahrzeuge“ → Tab „Plätze übernehmen“.

## Warum so und nicht über eine Schnittstelle

Keines der Portale bietet eine offene Schnittstelle zum Abholen einzelner Plätze. Searchforsites hat für Abonnenten nur Navi-Downloads (Garmin, TomTom). Trippa meldet sich deshalb nicht selbst beim Portal an, speichert keine Zugangsdaten und fragt nichts in Massen ab. Gelesen wird nur die Seite, die du gerade in deinem eigenen, beim Portal angemeldeten Browser offen hast, und nur wenn du klickst.

Übernommen werden Planungsmerkmale: Name, Position, Platzart, Preis, Ausstattung (Strom, Wasser, Entsorgung, WC, Dusche), Hund, Bewertung, Adresse (als Notiz), Portal-ID und Link. Keine Beschreibungstexte, keine Fotos.

## Drei Wege

| Weg | Installation | Bedienung |
| --- | --- | --- |
| Lesezeichen | keine, Knopf in die Lesezeichenleiste ziehen (Safari: Code kopieren) | Klick auf das Lesezeichen |
| Tampermonkey-Script `tools/browser/trippa.user.js` | Tampermonkey, Script importieren oder in der App herunterladen | Knopf „➜ Trippa“ unten rechts auf der Portalseite |
| Browser-Erweiterung `tools/browser/extension` | Chrome/Edge/Brave: `chrome://extensions` → Entwicklermodus → „Entpackte Erweiterung laden“ | Klick auf das Trippa-Symbol |

Zeigt eine Seite viele Plätze (Karte, Liste), vorher den Eintrag des gewünschten Platzes mit der Maus markieren. Dann wird nur die Markierung gelesen.

In Trippa erscheint der Platz als ausgefülltes Formular („Platz aus … übernehmen“): Zielreise und „Als Nacht für“ wählen, prüfen, speichern. Gibt es den Platz schon (gleiche Portal-ID, gleicher Link oder weniger als 150 m entfernt mit ähnlichem Namen), wird der vorhandene Platz geöffnet und nur um fehlende Angaben ergänzt; „Trotzdem als neuen Platz anlegen“ geht auch. Ohne gefundene Position wartet das Formular auf einen Klick in die Karte.

## Lokaler Eingangskorb

`npm run app` startet neben der App einen Eingangskorb unter `http://localhost:5173/api/inbox` (Code: `shared/src/inbox.ts`):

- `POST /api/inbox` legt einen Platz ab (JSON nach `SiteCapture` in `shared/src/site-capture.ts`), Kopfzeile `X-Trippa-Token` nötig.
- `GET /api/inbox/token` liefert das Token, aber nur an die App selbst, an Browser-Erweiterungen und an die vier Portale.
- `GET /api/inbox` und `DELETE /api/inbox/<id>` nur für die App.

Der Korb nimmt nur Anfragen an localhost an und schreibt nie selbst in eine Reise. Die offene App fragt ihn alle paar Sekunden ab und speichert über ihren normalen Weg (Firestore mit deiner Anmeldung oder lokal). Das Token liegt in `data/inbox/token` (anderer Ordner: `TRIPPA_INBOX_DIR`), abgelegte Plätze als JSON daneben.

Tampermonkey (`GM_xmlhttpRequest` mit `@connect localhost`) und die Erweiterung (Hintergrundskript mit `host_permissions` für localhost) brauchen keine CORS-Freigabe. Das Lesezeichen läuft in der Portalseite: Chrome fragt beim ersten Mal, ob die Seite auf Geräte im lokalen Netzwerk zugreifen darf. Wer das ablehnt oder wenn die Seite es verbietet, bekommt Trippa in einem neuen Tab mit dem Platz in der Adresse (`#uebernehmen=…`); das geht auch ohne laufenden Eingangskorb.

## Ein Portal anpassen oder ergänzen

Das Auslesen steckt in `extractSite` (`shared/src/site-capture.ts`). Es sucht der Reihe nach in JSON-LD, Meta-Angaben, Kartenlinks (Google, Apple, OSM, Waze), `data-lat`-Attributen, beschriftetem Text und Kartenskripten. `extractSite` und `collectPage` werden als Quelltext in Lesezeichen, Script und Erweiterung geschrieben und dürfen nichts außerhalb ihres Rumpfs benutzen. Nach einer Änderung `npm run build && npm run browser:build` ausführen; ein Test meldet veraltete Dateien in `tools/browser/`. Das Lesezeichen in der App ist danach neu in die Leiste zu ziehen.

Fehlen bei einem Portal Angaben, die Seite als HTML speichern (Datei → Seite speichern unter) und daraus einen Test in `shared/test/site-capture.test.ts` bauen.
