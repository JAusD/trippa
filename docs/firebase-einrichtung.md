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

Die HTML-Datei ist die Schottland-2027-Routenkarte. Danach eure E-Mail-Adressen als Mitglieder eintragen, z. B. per KI: „Trage joachim@… und … als Mitglieder der Reise schottland-2027 ein“ (Werkzeug `update_trip`).

## 6. Sicherung

Bis die automatische Sicherung nach Drive kommt (Phase 5), sichert dieser Befehl eine Reise als JSON-Datei:

```bash
TRIPPA_SERVICE_ACCOUNT=… npm run backup -- schottland-2027 ~/Google\ Drive/Trippa-Backup
```
