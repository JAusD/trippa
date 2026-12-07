# Recherche-Wächter

Der Wächter arbeitet die Recherche-Aufträge aus der App ab, ohne dass jemand Claude Desktop anstoßen muss: Engstellen („KI-Recherche anfordern“) und Landesinfo („Neu recherchieren lassen …“).

## So funktioniert es

```
App (Browser, später auch Handy)          Firestore                    Abarbeiter
  „KI-Recherche anfordern“  ──schreibt──▶  Stage.pinchChecks (offen)  ◀──beobachtet──  Recherche-Wächter
                                           Trip.countryRequests                         │ startet je Durchgang
  zeigt Antwort an          ◀──liest────   Antwort, Status erledigt   ◀──schreibt────   claude -p + trippa-MCP
```

- **Die App kennt den Abarbeiter nicht.** Sie schreibt nur Aufträge in die Reise und zeigt die Antworten an, die dort landen. Deshalb lässt sich der Abarbeiter austauschen (heute der Wächter auf dem Mac, später z. B. eine Cloud-Funktion), ohne die App zu ändern.
- **Der Wächter** (`tools/src/research-watcher.ts`) beobachtet Firestore live (Snapshot-Listener, nach dem Start werden nur Änderungen gelesen) bzw. bei lokalen Dateien alle 30 s den Ordner `data/`.
- Neue Aufträge warten 15 s, damit mehrere kurz nacheinander angelegte Aufträge einen gemeinsamen Durchgang bilden (je Reise und Art einer).
- Je Durchgang startet er `claude -p` mit dem trippa-MCP-Server. Claude darf nur die nötigen trippa-Werkzeuge, die Websuche und den Webabruf benutzen: keine Shell, keine Dateien, keine Rückfragen (`--permission-mode dontAsk --permission-prompts none`).
- Es läuft immer nur ein Durchgang gleichzeitig. Bleibt ein Auftrag offen (Fehler, keine Antwort), versucht der Wächter es nach 30 Minuten noch einmal, danach nicht mehr. „Neu anfordern“ in der App startet ihn wieder.
- Antworten tragen „recherchiert von claude-waechter“ (änderbar mit `TRIPPA_WORKER_USER`).

Gemeinsame Logik (offene Aufträge finden, Durchgänge bilden, Wiederholungen begrenzen, Schnittstelle `ResearchWorker`) steht in `shared/src/research-jobs.ts`, der Abarbeiter mit Claude Code in `tools/src/claude-worker.ts`.

## Einrichten auf dem Mac

Voraussetzungen:

1. trippa ist gebaut (`npm install && npm run build`) und der MCP-Server funktioniert, siehe [README](../README.md#mcp-server-einbinden).
2. [Claude Code](https://code.claude.com/docs/en/setup) ist installiert und angemeldet: im Terminal einmal `claude` starten und mit dem Claude-Konto anmelden. Version 2.1.259 oder neuer (`claude --version`), sonst `claude update`.

### Ausprobieren

```bash
cd /pfad/zu/trippa
TRIPPA_SERVICE_ACCOUNT=$HOME/.config/trippa/service-account.json npm run watcher -- --dry-run --once   # zeigt nur, was laufen würde
TRIPPA_SERVICE_ACCOUNT=$HOME/.config/trippa/service-account.json npm run watcher -- --once             # erledigt alle offenen Aufträge, dann Ende
TRIPPA_SERVICE_ACCOUNT=$HOME/.config/trippa/service-account.json npm run watcher                       # läuft dauerhaft, Strg+C beendet
```

Eine Engstelle braucht erfahrungsgemäß einige Minuten (Websuche), ein Land deutlich länger.

### Als Dienst im Hintergrund

1. Vorlage kopieren: `cp tools/launchd/de.trippa.recherche-waechter.plist ~/Library/LaunchAgents/`
2. In der Kopie alle Stellen mit `ÄNDERN` anpassen (Pfade von `which node` und `which claude`, trippa-Ordner, Dienstkonto, Benutzername).
3. Starten: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/de.trippa.recherche-waechter.plist`
4. Protokoll ansehen: `tail -f ~/Library/Logs/trippa-waechter.log`

Der Dienst startet bei jeder Anmeldung mit und nach einem Absturz neu. Beenden: `launchctl bootout gui/$(id -u)/de.trippa.recherche-waechter`. Nach einem Update von trippa: `npm run build`, dann `launchctl kickstart -k gui/$(id -u)/de.trippa.recherche-waechter`.

Weitere Einstellungen über Umgebungsvariablen (in der plist unter `EnvironmentVariables`): `TRIPPA_CLAUDE_MODEL` (z. B. `sonnet`), `TRIPPA_WORKER_DIR` (Arbeitsordner, Standard `~/.trippa/waechter`), `TRIPPA_POLL_SECONDS` (nur bei lokalen Dateien).

### Wenn es nicht klappt

| Meldung im Protokoll | Ursache |
| --- | --- |
| `Claude Code nicht gefunden` | `TRIPPA_CLAUDE_BIN` zeigt nicht auf `claude` (Pfad aus `which claude` eintragen) |
| `Not logged in` / `Authentication error` | Claude Code im Terminal einmal starten und anmelden |
| `unknown option '--permission-prompts'` | Claude Code zu alt: `claude update` |
| `MCP-Server nicht gebaut` | im trippa-Ordner `npm run build` |
| `Aufgegeben nach 2 Versuchen` | Claude hat den Auftrag zweimal nicht beantwortet; Meldung davor lesen, dann in der App neu anfordern |

## Was belegt ist und was nicht

- **Belegt** ([Doku zu `claude -p`](https://code.claude.com/docs/en/headless), [CLI-Referenz](https://code.claude.com/docs/en/cli-reference)): Druckmodus, `--mcp-config`, `--strict-mcp-config`, `--tools`, `--allowedTools`, `--permission-mode dontAsk`, `--permission-prompts none`, JSON-Ausgabe. Ohne `--bare` nutzt `claude -p` die Anmeldung von Claude Code; nur der Modus `--bare` verlangt ausdrücklich einen API-Schlüssel.
- **Getestet:** Die Optionen werden von Claude Code 2.1.337 angenommen; Wächter, Warteschlange und Aufruf sind mit Tests abgedeckt. Eine echte Recherche über den Wächter lief in der Entwicklungsumgebung nicht, weil dort kein Claude-Konto angemeldet ist. Der erste echte Lauf passiert also auf dem Mac.
- **Annahme:** Dass das eigene Skript, das die eigene Claude-Code-Installation für sich selbst aufruft, mit dem Abo in Ordnung ist. Die [Agent-SDK-Doku](https://code.claude.com/docs/en/agent-sdk/overview) schließt die Abo-Anmeldung nur für Produkte aus, die Dritte anbieten. Die Durchgänge zählen auf die Nutzungsgrenzen des Abos.
- **Einschränkung:** Der Wächter arbeitet nur, solange der Mac läuft und wach ist. Aufträge, die in der Zwischenzeit entstehen (auch vom Handy aus, sobald die App dort läuft), werden beim nächsten Start abgearbeitet.

## Später: Betrieb ohne eigenen Rechner (mobil)

Sobald die App unterwegs auf dem Handy benutzt wird und Antworten auch dann kommen sollen, wenn der Mac aus ist, braucht es einen Abarbeiter auf einem Server. Die App bleibt dabei unverändert, nur der Abarbeiter wird ausgetauscht.

- **Server-Abarbeiter:** eine Firebase Cloud Function (2. Generation), ausgelöst bei neuen Aufträgen (`onDocumentWritten` auf `trips/{id}/stages/{id}` und `trips/{id}`). Sie setzt die Schnittstelle `ResearchWorker` mit der Claude API um (Websuche als Server-Werkzeug) und schreibt die Antwort über `answerPinchCheck` bzw. `saveCountryInfo` aus `shared/src/edit.ts`, ohne MCP-Server. Voraussetzung: Firebase-Tarif Blaze (nutzungsabhängig, für diese Mengen voraussichtlich im kostenlosen Kontingent der Functions).
- **Kosten:** Das Claude-Abo lässt sich auf einem Server nicht nutzen; nötig ist ein API-Schlüssel mit eigener Abrechnung (im Secret Manager, nie in der App). Geschätzt, nicht gemessen: etwa 0,10 bis 0,30 € je Engstelle (einige Websuchen plus Modell), eine vollständige Landesinfo eher 1 bis 3 €. Zum Vergleich: Die Websuche kostet laut Preisliste 10 US-Dollar je 1000 Suchen, dazu kommen die Token.
- **Begrenzung:** Höchstzahl je Reise und Tag (z. B. 20 Engstellen, 3 Länder), ein Monatsbudget mit Stopp, Aufträge nur von angemeldeten Mitgliedern der Reise (Sicherheitsregeln). Der Status „in Arbeit“ wäre als eigenes Feld im Auftrag sinnvoll, damit die App ihn zeigen kann und kein zweiter Abarbeiter denselben Auftrag nimmt.
- **Caching:** Engstellen-Antworten sind ortsgebunden. Eine Antwort für dieselbe Stelle (gleiche Mitte auf 200 m, siehe `matchPinchCheck`) aus einer anderen Reise oder einer früheren Recherche kann bis `validUntil` (Baustellen) bzw. einige Monate (feste Beschränkungen) übernommen werden, statt neu zu suchen. Landesinfo gilt ohnehin je Land mit Prüffrist und wird von neuen Reisen übernommen.
- **Übergang:** Wächter auf dem Mac und Cloud-Funktion können nebeneinander laufen, sobald es den Status „in Arbeit“ gibt; bis dahin nur einen Abarbeiter aktiv lassen.
