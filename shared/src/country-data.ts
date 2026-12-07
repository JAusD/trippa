import { Country, type Country as CountryT } from "./countries.js";

/**
 * Erste Landesinfos (Phase 1). Die Hinweise sind von Hand recherchiert; jeder trägt seine Quelle
 * und das Datum der Prüfung. Die App rechnet daraus die Ampel (aktuell, Prüfung fällig, veraltet).
 *
 * Neue Hinweise hier ergänzen. Später übernimmt das ein Prüfauftrag über den MCP-Server,
 * so wie bei den Engstellen.
 */
const CHECKED = "2026-12-07";
const BY = "claude-recherche";

const raw: CountryT[] = [
  {
    id: "gb",
    name: "Vereinigtes Königreich",
    regions: [{ id: "sct", name: "Schottland" }, { id: "eng", name: "England" }, { id: "wls", name: "Wales" }, { id: "nir", name: "Nordirland" }],
    basics: { drivingSide: "links", currency: "GBP", emergency: "999 oder 112" },
    notes: [
      {
        id: "gb-eta", topic: "einreise", title: "Elektronische Einreiseerlaubnis (ETA)",
        text: "Deutsche brauchen für Urlaubsreisen eine ETA, 20 £ pro Person, auch für Kinder und Babys. Nur über die amtliche Seite beantragen, andere Anbieter verlangen mehr.",
        todo: { text: "ETA für alle Mitreisenden beantragen (20 £ pro Person)", when: "vorher" },
        sources: [{ label: "GOV.UK: ETA beantragen", url: "https://www.gov.uk/guidance/apply-for-an-electronic-travel-authorisation-eta" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-sct-promille", topic: "verkehr", region: "sct", title: "Promillegrenze",
        text: "In Schottland 50 mg Alkohol je 100 ml Blut (22 µg je 100 ml Atem), also strenger als im übrigen Vereinigten Königreich.",
        sources: [{ label: "mygov.scot: Drink-drive limit", url: "https://www.mygov.scot/drink-drive-limit" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-sct-lez", topic: "umweltzonen", region: "sct", title: "Umweltzonen (Low Emission Zones)",
        text: "Umweltzonen in den Zentren von Aberdeen, Dundee, Edinburgh und Glasgow, rund um die Uhr, Kontrolle per Kennzeichenkamera. Vorher das eigene Fahrzeug im amtlichen Prüfdienst nachsehen; eine Vorauszahlung statt Strafe gibt es nicht.",
        todo: { text: "Fahrzeug im LEZ-Prüfdienst nachsehen", when: "vorher" },
        sources: [
          { label: "mygov.scot: Low Emission Zones", url: "https://www.mygov.scot/low-emission-zones" },
          { label: "Fahrzeugprüfung", url: "https://vehicleemissionscheck.service.gov.scot/" },
        ],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-eng-dartford", topic: "maut", region: "eng", title: "Dartford Crossing (Dart Charge)",
        text: "Gebühr täglich 6 bis 22 Uhr, keine Schranken. Wohnmobile bis 9 Sitze zählen als Klasse B: 3,50 £ je Fahrt. Online bezahlen, sonst folgt ein Bußgeld.",
        todo: { text: "Dartford Crossing nach der Fahrt online bezahlen", when: "unterwegs" },
        sources: [{ label: "GOV.UK: Dart Charge", url: "https://www.gov.uk/pay-dartford-crossing-charge/charges" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-sct-calmac", topic: "faehren", region: "sct", title: "Fähren der Inseln (CalMac)",
        text: "CalMac hat eigene Klassen für Wohnmobile und Gespanne; Länge und Höhe bei der Buchung angeben. Für beliebte Überfahrten früh buchen, sonst nur Standby.",
        todo: { text: "Inselfähren früh buchen, Länge und Höhe angeben", when: "vorher" },
        sources: [{ label: "CalMac: Wohnmobile und Campingbusse", url: "https://www.calmac.co.uk/faqs/motorhome-campervan-and-caravans" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
    ],
  },
  {
    id: "fr",
    name: "Frankreich",
    basics: { drivingSide: "rechts", currency: "EUR", emergency: "112" },
    regions: [],
    notes: [
      {
        id: "fr-critair", topic: "umweltzonen", title: "Crit’Air-Plakette",
        text: "Auch ausländische Fahrzeuge brauchen die Plakette für die Umweltzonen (ZFE). Nur über certificat-air.gouv.fr bestellen, 3,70 € mit Versand, Lieferung 5 bis 10 Tage. Ohne Plakette 68 € Strafe. Achtung: Die Zukunft der ZFE ist politisch umstritten, Liste der Städte vor der Reise prüfen.",
        todo: { text: "Crit’Air-Plakette bestellen (Lieferzeit 5 bis 10 Tage)", when: "vorher" },
        sources: [
          { label: "france.fr: Crit’Air", url: "https://www.france.fr/en/article/crit-air-anti-pollution-vehicle-sticker/" },
          { label: "Amtliche Bestellseite", url: "https://www.certificat-air.gouv.fr/" },
        ],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "fr-maut-klassen", topic: "maut", title: "Mautklasse für Wohnmobile",
        text: "Wohnmobile von 2 bis 3 m Höhe und bis 3,5 t zahlen Klasse 2. Über 3 m gilt Klasse 3 (wie Lkw und Busse), das ist deutlich teurer.",
        sources: [{ label: "VINCI Autoroutes: Fahrzeugklassen", url: "https://www.vinci-autoroutes.com/fr/classes-vehicules" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "fr-fluxlibre", topic: "maut", title: "Maut ohne Schranke (péage à flux libre)",
        text: "Auf A79, A13/A14 und A69 gibt es keine Mautstationen. Ohne Mautbox binnen 72 Stunden online beim Betreiber zahlen, sonst 90 € Zuschlag (10 € bei Zahlung binnen 15 Tagen), später 375 €.",
        todo: { text: "Maut ohne Schranke binnen 72 Stunden online zahlen", when: "unterwegs" },
        sources: [{ label: "ecologie.gouv.fr: Péage à flux libre", url: "https://www.ecologie.gouv.fr/peage-flux-libre" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
    ],
  },
  {
    id: "nl",
    name: "Niederlande",
    basics: { drivingSide: "rechts", currency: "EUR", emergency: "112" },
    regions: [],
    notes: [
      {
        id: "nl-milieuzone", topic: "umweltzonen", title: "Umweltzonen (milieuzones)",
        text: "Gelten auch für ausländische Fahrzeuge, meist ohne Voranmeldung. Diesel ab Euro 4 in die grünen, ab Euro 5 in die blauen Zonen; andere Kraftstoffe überall. Wohnmobile nennt die Seite nicht ausdrücklich, deshalb die Regeln der jeweiligen Gemeinde prüfen.",
        sources: [{ label: "milieuzones.nl", url: "https://www.milieuzones.nl/en/english" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "nl-maut", topic: "maut", title: "Maut nur an einzelnen Bauwerken",
        text: "Keine Autobahnmaut. Kiltunnel rund 5 € für Wohnmobile, Blankenburgverbindung (A24) 1,57 € bis 3,5 t, Westerscheldetunnel je nach Höhe. Gezahlt wird per Kennzeichen (e-TOL), online binnen 72 Stunden.",
        todo: { text: "Tunnel- und Brückenmaut binnen 72 Stunden online zahlen", when: "unterwegs" },
        sources: [{ label: "ADAC: Maut in den Niederlanden", url: "https://www.adac.de/reise-freizeit/maut-vignette/niederlande/" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
    ],
  },
  {
    id: "be",
    name: "Belgien",
    basics: { drivingSide: "rechts", currency: "EUR", emergency: "112" },
    regions: [],
    notes: [
      {
        id: "be-lez", topic: "umweltzonen", title: "Umweltzonen in Antwerpen, Brüssel und Gent",
        text: "Ausländische Fahrzeuge müssen sich vor der Einfahrt einmalig auf der Seite der jeweiligen Zone registrieren, auch wenn sie die Abgasnorm erfüllen. Ohne Registrierung droht ein Bußgeld.",
        todo: { text: "Fahrzeug vor der Einfahrt bei der Umweltzone registrieren", when: "vorher" },
        sources: [
          { label: "Europäisches Verbraucherzentrum Belgien", url: "https://www.eccbe.eu/en/discover-your-rights/car/driving-in-europe/low-emission-zones-in-europe/" },
          { label: "lez.brussels", url: "https://lez.brussels/" },
        ],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
    ],
  },
];

/** Gemeinsame Notrufnummer: in allen EU-Ländern und im Vereinigten Königreich erreichbar. */
for (const c of raw) {
  c.notes.unshift({
    id: `${c.id}-112`, topic: "notfall", title: "Notruf",
    text: c.id === "gb"
      ? "999 ist die britische Notrufnummer, 112 funktioniert ebenfalls."
      : "112 erreicht Polizei, Feuerwehr und Rettungsdienst, kostenlos aus dem Fest- und Mobilnetz.",
    sources: [{ label: "Your Europe: Notruf 112", url: "https://europa.eu/youreurope/citizens/travel/security-and-emergencies/emergency/" }],
    checkedAt: CHECKED, checkedBy: BY, verified: "web",
  });
}

/** Geprüfte Landesinfos, nach ISO-Code. */
export const COUNTRIES: Record<string, CountryT> = Object.fromEntries(
  raw.map((c) => [c.id, Country.parse(c)]),
);

export const countryName = (iso: string): string => COUNTRIES[iso]?.name ?? iso.toUpperCase();
