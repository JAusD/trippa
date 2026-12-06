// Kategorien mit Farbe und Icon. Farben aus der Schottland-2027-Karte übernommen.
// Icons sind Namen aus dem Lucide-Icon-Satz (https://lucide.dev, ISC-Lizenz).

export interface CategoryDef {
  key: string;
  label: string;
  color: string;
  icon: string;
}

export const DEFAULT_POI_CATEGORIES: CategoryDef[] = [
  { key: "Castle", label: "Castle/Schloss", color: "#8e2f6f", icon: "castle" },
  { key: "Ruine", label: "Ruine", color: "#8a6436", icon: "landmark" },
  { key: "Historisch", label: "Hist. Stätte", color: "#55609e", icon: "scroll-text" },
  { key: "Kultur", label: "Kultur/Museum", color: "#a23b3b", icon: "theater" },
  { key: "Garten", label: "Garten", color: "#3a8a3a", icon: "flower-2" },
  { key: "Natur", label: "Naturwunder", color: "#16808f", icon: "mountain" },
  { key: "Küste", label: "Küste/Strand", color: "#2c68cf", icon: "waves" },
  { key: "Ort", label: "Ort/Stadt", color: "#6d6d6d", icon: "building-2" },
  { key: "Technik", label: "Technik/Kunst", color: "#c2620a", icon: "cog" },
  { key: "Sport", label: "Sport/Aktiv", color: "#4d7c0f", icon: "bike" },
];

export const DEFAULT_STAY_TYPES: CategoryDef[] = [
  { key: "Campingplatz", label: "Campingplatz", color: "#1f7a45", icon: "tent" },
  { key: "Stellplatz", label: "Stellplatz", color: "#2c68cf", icon: "caravan" },
  { key: "Bauernhof/Kleinplatz", label: "Bauernhof/Kleinplatz", color: "#8a6436", icon: "tractor" },
  { key: "Pub-Stellplatz", label: "Pub-Stellplatz", color: "#8e2f6f", icon: "beer" },
  { key: "Freistehen (Natur)", label: "Freistehen (Natur)", color: "#16808f", icon: "trees" },
  { key: "Parkplatz", label: "Parkplatz", color: "#6d6d6d", icon: "square-parking" },
  { key: "Parkplatz (buchbar)", label: "Parkplatz (buchbar)", color: "#c2620a", icon: "calendar-check" },
];

export const AMENITY_ICONS = {
  power: { label: "Strom", icon: "plug-zap" },
  water: { label: "Wasser", icon: "droplet" },
  disposal: { label: "Entsorgung", icon: "recycle" },
  wc: { label: "WC", icon: "toilet" },
  shower: { label: "Dusche", icon: "shower-head" },
  dogs: { label: "Hund", icon: "dog" },
} as const;
