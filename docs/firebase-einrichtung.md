# Firebase einrichten (einmalig, ca. 30 Minuten)

Firestore ist die zentrale Datenbank von Trippa. Sie läuft kostenlos im eigenen Google-Konto (Spark-Tarif: 1 GiB Daten, 50.000 Lesezugriffe und 20.000 Schreibzugriffe pro Tag).

## 1. Projekt anlegen

1. <https://console.firebase.google.com> öffnen und mit dem Google-Konto anmelden, dem die Daten gehören sollen.
2. **Projekt hinzufügen** → Name z. B. `trippa` → Google Analytics ausschalten → **Projekt erstellen**.

## 2. Firestore aktivieren

1. Links **Build → Firestore Database** → **Datenbank erstellen**.
2. Edition **Standard**, Standort **eur3 (Europa)** oder `europe-west3 (Frankfurt)`. Der Standort lässt sich später nicht ändern.
3. **Im Produktionsmodus starten** wählen.
4. Reiter **Regeln**: Inhalt von [`firestore.rules`](../firestore.rules) hineinkopieren → **Veröffentlichen**.

## 3. Google-Login aktivieren (für die Desktop-App, Phase 3)

1. **Build → Authentication** → **Jetzt starten**.
2. Anbieter **Google** aktivieren, Support-E-Mail wählen → **Speichern**.
3. Unter **Einstellungen → Autorisierte Domains** muss `localhost` stehen (ist normalerweise schon eingetragen).

## 3b. Web-App registrieren (Zugangsdaten für die Desktop-App)

1. Zahnrad → **Projekteinstellungen** → Reiter **Allgemein** → unten **App hinzufügen** → Symbol **Web** (`</>`).
2. Name z. B. `trippa-desktop`, Hosting **nicht** ankreuzen → **App registrieren**.
3. Firebase zeigt ein `firebaseConfig`-Objekt. Im Repository `app/.env.example` nach `app/.env.local` kopieren und die Werte eintragen:

   ```
   VITE_FIREBASE_API_KEY=<apiKey>
   VITE_FIREBASE_AUTH_DOMAIN=<authDomain>
   VITE_FIREBASE_PROJECT_ID=<projectId>
   VITE_FIREBASE_APP_ID=<appId>
   ```

   Diese Werte sind keine Geheimnisse (sie stecken in jeder Web-App). Geschützt sind die Daten durch die Regeln aus Schritt 2 und den Login. `app/.env.local` wird trotzdem nicht committet.
4. Wichtig: Die App zeigt nur Reisen, in deren Liste `members` eure Google-Adresse steht (siehe Schritt 5).
5. Wer die Regeln vor dem 6.12.2026 veröffentlicht hat: `firestore.rules` noch einmal hineinkopieren und veröffentlichen (neu: Regel `allow list` für die Reiseliste).

## 4. Dienstkonto für den MCP-Server

Der MCP-Server läuft auf eurem Rechner und greift mit einem Dienstkonto auf Firestore zu.

1. Zahnrad oben links → **Projekteinstellungen** → Reiter **Dienstkonten**.
2. **Neuen privaten Schlüssel generieren** → Datei herunterladen.
3. Datei an einen sicheren Ort legen, z. B. `~/.config/trippa/service-account.json`.
   - **Niemals ins Git-Repository legen** (das Repository ist öffentlich). Die `.gitignore` schließt `service-account*.json` aus, aber ein Ordner außerhalb des Repos ist sicherer.
   - Wer diese Datei hat, kann alle Reisedaten lesen und ändern. Sie gehört nur auf eure eigenen Rechner.

## 5. Schottland 2027 importieren

```bash
export TRIPPA_SERVICE_ACCOUNT=~/.config/trippa/service-account.json
npm install && npm run build   # einmalig bzw. nach jedem git pull
npm run import:schottland -- /pfad/zu/schottland-2027.html
```

Die HTML-Datei ist die Schottland-2027-Routenkarte. Danach eure E-Mail-Adressen als Mitglieder eintragen, z. B. per KI: „Trage joachim@… und … als Mitglieder der Reise schottland-2027 ein“ (Werkzeug `update_trip`). Es müssen genau die Google-Adressen sein, mit denen ihr euch in der App anmeldet.

## 5b. App starten

```bash
npm run app
```

Der Browser öffnet `http://localhost:5173`. Mit `app/.env.local` erscheint „Mit Google anmelden“; Änderungen der anderen Person oder eines KI-Agenten erscheinen sofort.

## 6. Sicherung

Bis die automatische Sicherung nach Drive kommt (Phase 5), sichert dieser Befehl eine Reise als JSON-Datei:

```bash
TRIPPA_SERVICE_ACCOUNT=… npm run backup -- schottland-2027 ~/Google\ Drive/Trippa-Backup
```
