import { Country, type Country as CountryT } from "./schema.js";

/**
 * Erste Landesinfos (Phase 1). Die Hinweise sind von Hand recherchiert; jeder trägt seine Quelle
 * und das Datum der Prüfung. Die App rechnet daraus die Ampel (aktuell, Prüfung fällig, veraltet).
 *
 * Neue Hinweise hier ergänzen. Später übernimmt das ein Prüfauftrag über den MCP-Server,
 * so wie bei den Engstellen.
 */
const CHECKED = "2026-12-07";
const BY = "claude-recherche";

// Häufig genutzte Quellen
const Q = {
  ukPet: { label: "GOV.UK: Haustier nach Großbritannien mitbringen", url: "https://www.gov.uk/bring-pet-to-great-britain" },
  ukPassport: { label: "GOV.UK: Heimtierausweis", url: "https://www.gov.uk/take-pet-abroad/pet-passport" },
  ukTapeworm: { label: "GOV.UK: Bandwurmbehandlung für Hunde", url: "https://www.gov.uk/bring-pet-to-uk/tapeworm-treatment-dogs" },
  ukBanned: { label: "GOV.UK: Verbotene Hundetypen", url: "https://www.gov.uk/control-dog-public/banned-dogs" },
  calmacPets: { label: "CalMac: Reisen mit Haustieren", url: "https://www.calmac.co.uk/faqs/on-the-ferry/pets" },
  euPets: { label: "Your Europe: Reisen mit Haustieren in der EU", url: "https://europa.eu/youreurope/citizens/travel/carry/pets-and-other-animals" },
  frCategory: { label: "service-public.gouv.fr: Kategorie-Hunde", url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F1839?lang=fr" },
  frCategoryAgri: { label: "agriculture.gouv.fr: Hunde der Kategorien 1 und 2", url: "https://agriculture.gouv.fr/les-chiens-de-categorie-1-et-2-et-les-chiens-dangereux" },
  power: { label: "promobil: Landstrom-Adapter für Europa (18.08.2026)", url: "https://www.promobil.de/weitere-ratgeber/wenn-der-cee-stecker-nicht-passt-diese-landstrom-adapter-bringen-camperinnen-durch-europa/" },
  ccAbroad: { label: "Caravan and Motorhome Club: Strom und Gas im Ausland", url: "https://caravanclub.co.uk/overseas-holidays/useful-information/electricity-and-gas" },
  gas: { label: "promobil: Gasversorgung im Ausland (12.05.2022)", url: "https://www.promobil.de/tipp/gasversorgung-im-ausland-diese-promobil-tipps-helfen-in-europa-und-marokko/" },
  water: { label: "TCS: Trinkwasser im Wohnmobil", url: "https://www.tcs.ch/fr/camping-voyages/camping-insider/conseils/preparatifs/eau-potable-dans-les-caravanes-et-les-camping-cars.php" },
};
const pets: ["hund", "katze"] = ["hund", "katze"];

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
      {
        id: "gb-haustier-einreise", topic: "haustiere", title: "Einreise mit Hund oder Katze",
        text: "Das Tier braucht einen Mikrochip (gesetzt vor der Tollwutimpfung) und eine Tollwutimpfung; einreisen darf es frühestens 21 volle Tage nach der Erstimpfung. Ein deutscher EU-Heimtierausweis wird anerkannt, wenn er vollständig ausgefüllt ist; nur Originale, keine Kopien. Die Überfahrt muss über eine für Tiere zugelassene Route und Gesellschaft laufen. Erfüllt das Tier die Regeln nicht, droht Quarantäne bis zu 4 Monate, bei Anreise per Schiff auch die Zurückweisung.",
        appliesTo: { species: pets },
        todo: { text: "Heimtierausweis prüfen: Chip, Tollwutimpfung (mind. 21 Tage vor Einreise), Fähre für Tiere zugelassen", when: "vorher" },
        sources: [Q.ukPet, Q.ukPassport],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-hund-bandwurm", topic: "haustiere", title: "Bandwurmbehandlung für Hunde",
        text: "Vor jeder Einreise nach Großbritannien muss ein Tierarzt den Hund gegen den Fuchsbandwurm behandeln (Wirkstoff Praziquantel oder gleichwertig): frühestens 120 Stunden (5 Tage), spätestens 24 Stunden vor der Ankunft. Im Ausweis stehen Mittel, Hersteller, Datum, Uhrzeit, Stempel und Unterschrift. Verzögert sich die Reise über 5 Tage, ist eine neue Behandlung nötig.",
        appliesTo: { dog: true },
        todo: { text: "Tierarzttermin für die Bandwurmbehandlung 1 bis 5 Tage vor der Ankunft in Großbritannien", when: "vorher" },
        sources: [Q.ukTapeworm],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-hund-verbotene-typen", topic: "haustiere", title: "Verbotene Hundetypen",
        text: "Pit Bull Terrier, Japanese Tosa, Dogo Argentino, Fila Brasileiro und XL Bully sind ohne gültige Ausnahmebescheinigung (Certificate of Exemption) verboten. Entscheidend ist das Aussehen, nicht Rasse oder Name: Auch ein Mischling mit vielen typischen Merkmalen kann darunter fallen.",
        appliesTo: { dog: true },
        breeds: ["pit bull", "pitbull", "tosa", "dogo argentino", "fila brasileiro", "xl bully", "american bully", "bully"],
        sources: [Q.ukBanned, Q.ukPet],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-sct-calmac-tiere", topic: "faehren", region: "sct", title: "Tiere auf CalMac-Fähren",
        text: "Jedes Tier braucht ein Tierticket, das kostenlos mit der Überfahrt gebucht wird. „Pet in passenger lounge“: Tierbereiche drinnen, Plätze begrenzt. „Pet remains in car“: unbegrenzt, aber während der Überfahrt kein Zugang zum Fahrzeugdeck. An Bord an der Leine, nicht auf Sitzen, nicht in Gastronomie- und Teppichbereichen. Für Katzen nennt CalMac keine eigenen Regeln, vorher nachfragen.",
        appliesTo: { species: pets },
        todo: { text: "Bei jeder CalMac-Buchung ein Tierticket je Tier mitbuchen", when: "vorher" },
        sources: [Q.calmacPets],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-strom", topic: "wohnmobil", title: "Strom",
        text: "Campingplätze haben meist den blauen CEE-Stecker (16 A). Britische Haushaltssteckdosen (Typ G) passen zu nichts vom Festland, dafür braucht es einen Adapter Typ G auf CEE. Auf britischen Plätzen ist die Polarität in der Regel richtig, auf dem Festland oft vertauscht.",
        sources: [Q.power, Q.ccAbroad],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-gas", topic: "wohnmobil", title: "Gas",
        text: "Calor-Flaschen gibt es nur im Vereinigten Königreich zu tauschen, im Ausland gekaufte oder gemietete Flaschen lassen sich dort nicht tauschen. Für britische Flaschen braucht der deutsche Regler einen passenden Entnahmeadapter. Campingaz (bis 2,8 kg) lässt sich fast überall in Europa tauschen, auch hier. Autogas-Tankstellen (LPG) haben den Bajonett-Anschluss.",
        todo: { text: "Gasvorrat für Großbritannien planen: genug eigene Flaschen oder Adapter für britische Flaschen bzw. Campingaz", when: "vorher" },
        sources: [Q.ccAbroad, Q.gas],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-sct-wasser", topic: "wohnmobil", region: "sct", title: "Trinkwasser",
        text: "Leitungswasser ist sehr gut: 2025 erfüllten 99,88 % von 137.947 Proben am Wasserhahn die Vorgaben. Beim Befüllen eigenen, sauberen Schlauch nehmen, nicht den Schlauch der Station.",
        sources: [{ label: "gov.scot: Drinking Water in Scotland 2025 (27.08.2026)", url: "https://www.gov.scot/news/drinking-water-in-scotland-2025/" }, Q.water],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "gb-sct-uebernachten", topic: "wohnmobil", region: "sct", title: "Übernachten außerhalb von Plätzen",
        text: "Das schottische Jedermannsrecht (Outdoor Access Code) gilt nicht für Kraftfahrzeuge, also auch nicht für das Übernachten im Wohnmobil. Grundbesitzer dürfen das Parken auf ihrem Land beschränken. Empfohlen wird, Camping- und Stellplätze vorab zu buchen.",
        sources: [{ label: "NFU Scotland: Übernachten im Wohnmobil", url: "https://www.nfus.org.uk/policy/campaigns/access-information-hub/camper-vans.aspx" }],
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
      {
        id: "fr-hund-kategorie", topic: "haustiere", title: "Kategorie-Hunde (Kampf- und Wachhunde)",
        text: "Kategorie 1 sind Hunde ohne Stammbaum, die American Staffordshire Terrier („Pitbull“), Mastiff („Boerbull“) oder Tosa ähneln: Die Einfuhr nach Frankreich ist verboten (bis 6 Monate Haft und 15.000 € Strafe). Kategorie 2 sind American Staffordshire Terrier, Rottweiler und Tosa mit Stammbaum sowie Rottweiler-ähnliche Hunde ohne Stammbaum: draußen, in öffentlichen Gebäuden und Verkehrsmitteln nur an der Leine und mit Maulkorb. Zur Kategorie gehört ein Hund nach Aussehen; im Zweifel eine tierärztliche Bescheinigung mitführen.",
        appliesTo: { dog: true },
        breeds: ["staffordshire", "amstaff", "pit bull", "pitbull", "mastiff", "boerboel", "boerbull", "tosa", "rottweiler"],
        sources: [Q.frCategory, Q.frCategoryAgri],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "fr-strom", topic: "wohnmobil", title: "Strom",
        text: "Haushaltssteckdosen sind Typ E mit Erdungsstift. Ein Adapter von Schuko auf CEE braucht deshalb einen Hybridstecker (CEE 7/7) mit Loch in der Mitte. Auf Campingplätzen oft nur 3 bis 10 A, die Polarität ist häufig vertauscht; ein Polaritätsprüfer hilft.",
        sources: [Q.power, Q.ccAbroad],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "fr-gas", topic: "wohnmobil", title: "Gas",
        text: "Ob deutsche Flaschen befüllt werden, ist nicht gesichert. Sicher geht: französische Flasche mieten (Pfand zurück bei Rückgabe) oder kaufen und mit einem Entnahmeadapter aus dem Europa-Set anschließen; vorher Höhe und Durchmesser mit dem Gaskasten vergleichen. Campingaz lässt sich fast überall tauschen. Autogas-Tankstellen (GPL) haben den Dish-Anschluss.",
        sources: [Q.gas, Q.ccAbroad],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "fr-wasser", topic: "wohnmobil", title: "Trinkwasser",
        text: "Leitungswasser ist laut Gesundheitsministerium von guter Qualität und kann ohne Bedenken getrunken werden, solange Gemeinde, Versorger oder Gesundheitsbehörde (ARS) nichts anderes melden. Die Messwerte jeder Gemeinde stehen auf eaupotable.sante.gouv.fr. An Ver- und Entsorgungsstellen auf Schilder achten („eau non potable“ heißt kein Trinkwasser) und den eigenen Schlauch nehmen.",
        sources: [{ label: "sante.fr: Qualität des Leitungswassers", url: "https://www.sante.fr/eau-du-robinet" }, Q.water],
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
      {
        id: "nl-strom", topic: "wohnmobil", title: "Strom",
        text: "Haushaltssteckdosen sind Typ F wie in Deutschland, ein Adapter von Schuko auf CEE passt. Auf Campingplätzen ist oft nur wenig Strom freigegeben und die Polarität kann vertauscht sein.",
        sources: [Q.power, Q.ccAbroad],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "nl-gas", topic: "wohnmobil", title: "Gas",
        text: "Deutsche Gasflaschen lassen sich grundsätzlich befüllen, dafür einen Füll-Adapter mitnehmen. Autogas-Tankstellen haben den niederländischen Bajonett-Anschluss.",
        sources: [Q.gas, { label: "The Camping Store: LPG-Füllnippel Niederlande (Bajonett)", url: "https://www.thecampingstore.eu/en/brands/lpg-techni/lpg-techni-lpg-filler-nipple-netherlands-bayonet" }],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "nl-wasser", topic: "wohnmobil", title: "Trinkwasser",
        text: "Leitungswasser ist laut Regierung sauber und sicher und erfüllt fast immer die Vorgaben der Trinkwasserverordnung. Beim Befüllen eigenen, sauberen Schlauch nehmen.",
        sources: [{ label: "Rijksoverheid: Qualität des Trinkwassers", url: "https://www.rijksoverheid.nl/documenten/vraag-en-antwoord/drinkwater/hoe-is-de-kwaliteit-van-het-drinkwater-in-nederland" }, Q.water],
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
      {
        id: "be-strom", topic: "wohnmobil", title: "Strom",
        text: "Haushaltssteckdosen sind Typ E mit Erdungsstift. Ein Adapter von Schuko auf CEE braucht deshalb einen Hybridstecker (CEE 7/7) mit Loch in der Mitte. Auf Campingplätzen oft nur 3 bis 10 A, die Polarität ist häufig vertauscht; ein Polaritätsprüfer hilft.",
        sources: [Q.power, Q.ccAbroad],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "be-gas", topic: "wohnmobil", title: "Gas",
        text: "Deutsche Gasflaschen lassen sich grundsätzlich befüllen, dafür einen Füll-Adapter mitnehmen. Autogas-Tankstellen haben den ACME-Anschluss wie in Deutschland.",
        sources: [Q.gas],
        checkedAt: CHECKED, checkedBy: BY, verified: "web",
      },
      {
        id: "be-wasser", topic: "wohnmobil", title: "Trinkwasser",
        text: "In Flandern erfüllten 2024 99,6 % der Leitungswasserproben die Qualitätsvorgaben. Beim Befüllen eigenen, sauberen Schlauch nehmen.",
        sources: [{ label: "Statistiek Vlaanderen: Trinkwasserqualität", url: "https://www.vlaanderen.be/statistiek-vlaanderen/milieu-en-natuur/drinkwaterkwaliteit" }, Q.water],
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

/**
 * EU-Regeln für Hund und Katze: in jedem EU-Land gleich. Gleiche ID in allen Ländern, damit die Aufgabe
 * nur einmal in der Liste steht.
 */
for (const c of raw) {
  if (c.id === "gb") continue;
  c.notes.push({
    id: "eu-heimtier", topic: "haustiere", title: "Reisen mit Hund oder Katze in der EU",
    text: "Pflicht sind ein Mikrochip, der EU-Heimtierausweis und eine gültige Tollwutimpfung. Die Erstimpfung gibt es ab einem Alter von 12 Wochen, gereist werden darf frühestens 21 Tage danach. Auffrischungen vor Ablauf der alten Impfung geben lassen, sonst gilt sie als neue Erstimpfung mit neuer Wartezeit. Höchstens 5 Tiere je Person.",
    appliesTo: { species: pets },
    todo: { text: "Heimtierausweis prüfen: Tollwutimpfung gilt über die ganze Reise", when: "vorher" },
    sources: [Q.euPets],
    checkedAt: CHECKED, checkedBy: BY, verified: "web",
  });
}

/** Geprüfte Landesinfos, nach ISO-Code. */
export const COUNTRIES: Record<string, CountryT> = Object.fromEntries(
  raw.map((c) => [c.id, Country.parse(c)]),
);

/** Länder Europas (ISO klein), zur Auswahl in der Landesinfo. */
export const EUROPE = [
  "ad", "al", "at", "ba", "be", "bg", "by", "ch", "cy", "cz", "de", "dk", "ee", "es", "fi", "fo", "fr", "gb", "gi", "gr",
  "hr", "hu", "ie", "is", "it", "li", "lt", "lu", "lv", "mc", "md", "me", "mk", "mt", "nl", "no", "pl", "pt", "ro", "rs",
  "ru", "se", "si", "sk", "sm", "tr", "ua", "va", "xk",
];

let names: Intl.DisplayNames | null | undefined;
/** Deutscher Name eines Landes: aus der Landesinfo, sonst aus Intl (Browser und Node). */
export function countryName(iso: string, trip?: { countryInfo?: CountryT[] }): string {
  const known = trip?.countryInfo?.find((c) => c.id === iso)?.name ?? COUNTRIES[iso]?.name;
  if (known) return known;
  if (names === undefined) { try { names = new Intl.DisplayNames(["de"], { type: "region" }); } catch { names = null; } }
  try { return (iso === "xk" ? "Kosovo" : names?.of(iso.toUpperCase())) ?? iso.toUpperCase(); } catch { return iso.toUpperCase(); }
}

/**
 * Landesinfo eines Landes für eine Reise: mitgelieferte Hinweise (COUNTRIES) plus die von Claude recherchierten
 * (`trip.countryInfo`). Gleiche Hinweis-ID: der neuere Prüfstand gewinnt. Ohne beides: undefined.
 */
export function countryFor(iso: string, trip?: { countryInfo?: CountryT[] }): CountryT | undefined {
  const base = COUNTRIES[iso];
  const res = trip?.countryInfo?.find((c) => c.id === iso);
  if (!res) return base;
  if (!base) return res;
  const notes = new Map(base.notes.map((n) => [n.id, n]));
  for (const n of res.notes) {
    const old = notes.get(n.id);
    if (!old || n.checkedAt >= old.checkedAt) notes.set(n.id, n);
  }
  const regions = [...base.regions, ...res.regions.filter((r) => !base.regions.some((x) => x.id === r.id))];
  return { ...base, regions, basics: { ...base.basics, ...res.basics }, notes: [...notes.values()] };
}
