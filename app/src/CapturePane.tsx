import { useEffect, useMemo, useRef, useState } from "react";
import { bookmarkletCode, userscriptCode } from "@trippa/shared/browser";
import { useInboxToken } from "./capture";

const REPO = "https://github.com/jausd/trippa/tree/main/tools/browser";

/**
 * Einrichtung „Plätze übernehmen“: Lesezeichen, Tampermonkey-Script, Browser-Erweiterung.
 * Alle drei laufen im eigenen, beim Portal angemeldeten Browser und schicken nur den gerade offenen Platz.
 */
export function CapturePane() {
  const token = useInboxToken();
  const origin = location.origin;
  const code = useMemo(() => bookmarkletCode(origin, token), [origin, token]);
  const link = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState<string>();
  // React blockiert javascript:-Adressen im href; deshalb direkt am Element setzen
  useEffect(() => { link.current?.setAttribute("href", code); }, [code]);

  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(undefined), 2500); } catch { setCopied("Kopieren nicht erlaubt"); }
  };
  const download = () => {
    const blob = new Blob([userscriptCode(origin, token)], { type: "text/javascript" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "trippa.user.js";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="capture-help">
      <p>
        Plätze aus <b>Searchforsites</b>, <b>Campercontact</b>, <b>park4night</b> und <b>PiNCAMP</b> mit einem Klick übernehmen.
        Das läuft in deinem eigenen Browser, in dem du beim Portal angemeldet bist: Gelesen wird nur die gerade offene Seite,
        Trippa speichert keine Zugangsdaten und fragt kein Portal selbst ab. Übernommen werden Name, Position, Preis, Ausstattung,
        Hund, Bewertung, Adresse und Link, keine Beschreibungen oder Fotos.
      </p>
      <p>In Trippa öffnet sich dann das ausgefüllte Formular: Reise und Nacht wählen, prüfen, speichern. Ist der Platz schon eingetragen, werden nur fehlende Angaben ergänzt.</p>
      {!token && <p className="form-error">Der lokale Eingangskorb antwortet nicht. Er läuft mit <code>npm run app</code>; das Lesezeichen geht trotzdem (es öffnet Trippa dann direkt).</p>}

      <h3>1. Lesezeichen (ohne Installation)</h3>
      <ol>
        <li>Diesen Knopf in die Lesezeichenleiste ziehen: <a ref={link} className="bookmarklet" onClick={(e) => e.preventDefault()} title="In die Lesezeichenleiste ziehen">➜ Trippa</a></li>
        <li>Safari: ein beliebiges Lesezeichen anlegen, bearbeiten und als Adresse den Code einfügen: <button className="btn ghost" onClick={() => void copy("Lesezeichen", code)}>Code kopieren</button></li>
        <li>Auf der Platzseite des Portals auf das Lesezeichen klicken. Zeigt die Seite viele Plätze (Karte, Liste), vorher den Eintrag des Platzes mit der Maus markieren.</li>
      </ol>

      <h3>2. Tampermonkey-Script (Knopf direkt auf der Portalseite)</h3>
      <ol>
        <li><a href="https://www.tampermonkey.net/" target="_blank" rel="noreferrer">Tampermonkey</a> installieren.</li>
        <li><button className="btn ghost" onClick={download}>trippa.user.js herunterladen</button> und in Tampermonkey öffnen (Dashboard → Hilfsprogramme → Datei importieren), oder die Datei <code>tools/browser/trippa.user.js</code> aus dem Repository nehmen.</li>
        <li>Auf den Portalseiten erscheint unten rechts „➜ Trippa“. Beim ersten Mal fragt Tampermonkey, ob das Script mit localhost sprechen darf: „Immer erlauben“.</li>
      </ol>

      <h3>3. Browser-Erweiterung (Chrome, Edge, Brave)</h3>
      <ol>
        <li>Ordner <a href={REPO} target="_blank" rel="noreferrer"><code>tools/browser/extension</code></a> aus deinem Trippa-Ordner nehmen.</li>
        <li><code>chrome://extensions</code> öffnen, Entwicklermodus an, „Entpackte Erweiterung laden“ und den Ordner wählen.</li>
        <li>Auf einer Platzseite auf das Trippa-Symbol klicken. Die Erweiterung liest nur den Tab, in dem du klickst.</li>
      </ol>

      <h3>Technik</h3>
      <p>
        Script und Erweiterung schicken den Platz an den lokalen Eingangskorb <code>{origin}/api/inbox</code> (nur über localhost erreichbar,
        mit Token in der Kopfzeile <code>X-Trippa-Token</code>). Die offene App holt ihn von dort und speichert wie gewohnt.
        Token: <code>{token ?? "–"}</code> <button className="btn ghost" disabled={!token} onClick={() => token && void copy("Token", token)}>kopieren</button>
      </p>
      {copied && <p className="muted">{copied === "Kopieren nicht erlaubt" ? copied : `${copied} kopiert.`}</p>}
    </div>
  );
}
