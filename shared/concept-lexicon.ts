/**
 * Concept lexicon — the ~1,000-word vocabulary that sits *above* the 125-sector
 * art library.
 *
 * Each of the 125 sectors in `./sector-art` is expanded into **8 concrete,
 * people-free concepts** (125 × 8 = 1,000). A concept is a directly
 * photographable noun/object ("wheat field", "oil refinery", "cattle ranch"),
 * not a portrait, ceremony or event, so the picture a customer sees depicts the
 * thing the catalogue record is actually about.
 *
 * The real photographs are fetched offline from Wikimedia Commons by
 * `scripts/fetch-sector-photos.py` (MODE=concept) into
 * `client/public/assets/concept-photos/<concept-id>/<n>.webp`
 * (served at `/assets/concept-photos/...`); the per-concept counts are emitted
 * by `scripts/generate-sector-photo-counts.ts`.
 *
 * The matcher in `./concept-match` turns a free-text catalogue record — company
 * name, industry, description — into the closest concept (BM25 over the concept
 * label + its parent sector's keywords) and then a stable photo, falling back to
 * the sector library when nothing scores.
 *
 * This module is deliberately environment-neutral (no Node-only imports) so the
 * server, the admin console and the customer browser all resolve the same
 * concept for the same text.
 */

export type ConceptDef = {
  /** Stable slug, also the on-disk folder name. */
  id: string;
  /** Human-facing concept word/phrase. */
  label: string;
  /** Parent sector id from `./sector-art` (image fallback + extra match context). */
  sector: string;
};

/**
 * Eight concrete concepts per sector, in `SECTOR_ART_DEFS` order. Labels must be
 * things a camera can point at — no people, ceremonies or events.
 */
const CONCEPTS_BY_SECTOR: Readonly<Record<string, readonly string[]>> = {
  // — Agriculture & food —
  grains: ["wheat field", "corn field", "rice paddy", "barley field", "grain silo", "wheat harvest", "flour mill", "grain storage"],
  oilseeds: ["soybean field", "sunflower field", "rapeseed field", "palm oil plantation", "peanut field", "olive grove", "oil press", "edible oil bottles"],
  pulses: ["lentil field", "chickpea field", "bean field", "pea field", "legume harvest", "pulse sacks", "bean storage", "pulse market"],
  vegetables: ["tomato greenhouse", "vegetable farm", "onion field", "potato field", "cabbage field", "carrot field", "vegetable crates", "vegetable market"],
  "fruit-nuts": ["apple orchard", "banana plantation", "citrus grove", "mango orchard", "cashew plantation", "berry farm", "nut trees", "fruit market"],
  viticulture: ["vineyard", "winery", "wine cellar", "wine bottles", "grape harvest", "wine barrels", "wine press", "wine labels"],
  sugar: ["sugarcane field", "sugar beet field", "sugar mill", "sugar refinery", "sugar cubes", "molasses tank", "sugar factory", "raw sugar bags"],
  "beverage-crops": ["tea plantation", "coffee plantation", "cocoa farm", "coffee beans", "tea factory", "coffee roaster", "tea leaves", "coffee sacks"],
  "fibre-crops": ["cotton field", "cotton bales", "jute field", "hemp field", "flax field", "sisal plantation", "cotton gin", "textile fibre"],
  livestock: ["cattle ranch", "cattle herd", "sheep farm", "goat farm", "grazing pasture", "livestock barn", "feedlot", "cattle yard"],
  dairy: ["dairy farm", "milking parlour", "dairy cows", "milk tank", "cheese factory", "butter churn", "milk bottles", "dairy plant"],
  poultry: ["chicken farm", "poultry house", "egg farm", "egg trays", "broiler house", "chicken coop", "poultry processing", "egg cartons"],
  aquaculture: ["fish farm", "fish hatchery", "salmon farm", "shrimp pond", "fishing boat", "fish cages", "oyster farm", "aquaculture tanks"],
  floriculture: ["flower greenhouse", "flower field", "rose garden", "orchid nursery", "cut flowers", "plant nursery", "flower market", "potted plants"],
  "agri-inputs": ["fertilizer plant", "fertilizer bags", "fertilizer silo", "pesticide sprayer", "crop sprayer", "agrochemical tanks", "seed treatment", "fertilizer spreader"],
  "farm-machinery": ["tractor", "combine harvester", "farm plough", "seed drill", "tractor trailer", "hay baler", "farm equipment", "crop sprayer machine"],
  agritech: ["agricultural drone", "soil sensor", "farm robot", "greenhouse automation", "precision farming", "farm software", "irrigation controller", "smart farming"],
  "agri-processing": ["flour mill", "food factory", "cannery", "bakery", "brewery", "sugar mill", "dairy plant", "bottling plant"],
  "food-retail": ["supermarket", "grocery store", "food market", "fruit stall", "butcher shop", "bakery shop", "convenience store", "food shelves"],

  // — Forestry & environment —
  forestry: ["forest", "sawmill", "logging truck", "timber yard", "log pile", "lumber mill", "pine forest", "tree felling"],
  "forest-conservation": ["rainforest", "forest canopy", "protected forest", "forest reserve", "woodland", "jungle", "forest ranger station", "conservation forest"],
  reforestation: ["tree nursery", "tree planting", "sapling rows", "plantation forest", "seedling trays", "forest restoration", "young trees", "woodland"],
  "soil-carbon": ["cover crop field", "no-till field", "compost heap", "agroforestry", "farmland", "crop rotation", "organic field", "soil"],
  "blue-carbon": ["mangrove forest", "seagrass meadow", "salt marsh", "coastal wetland", "mangrove roots", "tidal flat", "estuary", "coastal lagoon"],
  "environmental-services": ["water treatment plant", "air quality monitor", "remediation site", "recycling plant", "environmental lab", "clean-up site", "environmental monitoring", "green technology"],
  "waste-management": ["landfill", "recycling plant", "waste bins", "compost facility", "garbage truck", "recycling bins", "incinerator", "waste sorting"],
  "water-utilities": ["water treatment plant", "water tower", "reservoir", "wastewater plant", "water pipes", "water pump", "desalination plant", "water tank"],

  // — Energy —
  solar: ["solar farm", "solar panels", "solar rooftop", "photovoltaic array", "solar power plant", "solar tracker", "solar cells", "solar inverter"],
  wind: ["wind turbine", "wind farm", "offshore wind", "windmill", "wind turbine blades", "wind power plant", "anemometer", "nacelle"],
  hydropower: ["hydroelectric dam", "reservoir", "hydropower plant", "water turbine", "spillway", "dam wall", "penstock", "river dam"],
  geothermal: ["geothermal plant", "geothermal well", "steam pipes", "geothermal power station", "hot spring", "cooling tower", "geothermal turbine", "drilling rig"],
  "marine-energy": ["tidal turbine", "wave energy device", "ocean platform", "tidal barrage", "wave power", "marine turbine", "offshore platform", "buoy"],
  bioenergy: ["biomass plant", "biogas digester", "wood pellets", "biomass boiler", "bioenergy plant", "straw bales", "biogas plant", "biomass storage"],
  "battery-storage": ["battery storage", "lithium battery", "battery rack", "grid battery", "battery cells", "energy storage container", "battery plant", "power bank"],
  hydrogen: ["hydrogen plant", "electrolyser", "hydrogen tanks", "hydrogen storage", "ammonia plant", "hydrogen pipeline", "hydrogen station", "fuel cell"],
  "grid-infrastructure": ["electricity pylon", "power lines", "substation", "transmission tower", "electrical grid", "transformer", "switchyard", "power cables"],
  "energy-efficiency": ["insulation", "led lighting", "energy audit", "smart meter", "efficient boiler", "building insulation", "window glazing", "thermostat"],
  "ev-charging": ["ev charging station", "charging point", "electric car charger", "charging park", "charge point", "ev plug", "charging cable", "charging hub"],
  "oil-gas": ["oil refinery", "oil rig", "oil pump", "gas pipeline", "storage tanks", "oil wells", "offshore platform", "petroleum refinery"],
  coal: ["coal mine", "coal pile", "coal power plant", "coal train", "open-pit mine", "coal conveyor", "coal stockpile", "mining truck"],
  nuclear: ["nuclear power plant", "nuclear reactor", "cooling towers", "nuclear fuel", "control room", "nuclear turbine hall", "uranium", "reactor building"],
  utilities: ["power plant", "power station", "electricity substation", "utility poles", "gasworks", "power grid", "generating station", "utility truck"],

  // — Mining & materials —
  "gold-mining": ["gold mine", "gold bars", "gold nuggets", "mine shaft", "gold refinery", "mining pit", "gold ore", "precious metal"],
  "metals-mining": ["copper mine", "iron ore mine", "open-pit mine", "mine tunnel", "ore conveyor", "mining excavator", "mineral ore", "mine headframe"],
  quarrying: ["quarry", "gravel pit", "crushed stone", "sand pit", "stone crusher", "aggregate pile", "rock quarry", "quarry machinery"],
  steel: ["steel mill", "blast furnace", "steel coils", "molten steel", "rolling mill", "steel plant", "steel beams", "foundry"],
  cement: ["cement plant", "cement silo", "concrete mixer", "cement bags", "clinker", "concrete blocks", "rotary kiln", "ready-mix truck"],
  chemicals: ["chemical plant", "chemical tanks", "petrochemical plant", "storage tanks", "chemical reactor", "pipelines", "chemical drums", "process plant"],
  plastics: ["plastic factory", "injection moulding", "plastic pellets", "plastic bottles", "rubber plant", "plastic pipes", "plastic sheets", "moulding machine"],
  textiles: ["textile mill", "weaving loom", "fabric rolls", "spinning mill", "cotton fabric", "sewing machine", "garment factory", "cloth rolls"],
  "wood-products": ["sawmill", "plywood", "timber planks", "wood logs", "paper mill", "pulp", "wood panels", "lumber"],
  furniture: ["furniture factory", "wooden chair", "sofa", "furniture showroom", "wooden table", "cabinet", "upholstery", "workbench"],
  "glass-ceramics": ["glass factory", "ceramic tiles", "porcelain", "glass furnace", "glass bottles", "pottery", "tile kiln", "glass sheets"],

  // — Industrials & manufacturing —
  aerospace: ["airport", "aeroplane", "aircraft", "airplane wing", "jet engine", "airliner", "hangar", "aircraft assembly"],
  defence: ["military tank", "warship", "fighter jet", "armoured vehicle", "military base", "artillery", "missile", "submarine"],
  automotive: ["car factory", "automobile", "car assembly line", "car engine", "car showroom", "vehicle", "car parts", "car chassis"],
  shipbuilding: ["shipyard", "cargo ship", "ship hull", "container ship", "dry dock", "ship propeller", "vessel", "ship under construction"],
  rail: ["railway", "train", "locomotive", "rail tracks", "train station", "freight train", "railcar", "railway bridge"],
  machinery: ["industrial machine", "machine tool", "factory equipment", "heavy machinery", "pump", "generator", "conveyor", "gearbox"],
  electronics: ["semiconductor", "circuit board", "microchip", "electronics factory", "wafer", "electronic components", "printed circuit board", "chip plant"],
  computing: ["computer", "server rack", "data centre", "computer lab", "laptop", "computer hardware", "server room", "desktop computer"],
  telecom: ["cell tower", "telecom mast", "satellite dish", "mobile network tower", "telephone", "fibre optic cables", "antenna", "telecom equipment"],
  robotics: ["industrial robot", "robotic arm", "assembly robot", "robot arm", "automation line", "robot factory", "robotic machine", "cobot"],
  packaging: ["packaging factory", "cardboard boxes", "bottles", "cartons", "packaging line", "crates", "pallets", "food packaging"],
  "sporting-goods": ["sports equipment", "football", "bicycle", "sports shop", "tennis racket", "gym equipment", "cricket bat", "sporting goods store"],

  // — Construction & real estate —
  construction: ["construction site", "crane", "building under construction", "excavator", "scaffolding", "cement mixer", "building frame", "tower crane"],
  "real-estate": ["office building", "apartment block", "residential building", "skyscraper", "house", "commercial building", "real estate", "city building"],
  mortgage: ["house facade", "home", "house keys", "suburban home", "mortgage documents", "house for sale", "residential house", "front door"],
  infrastructure: ["bridge", "highway", "tunnel", "road", "overpass", "dam", "public infrastructure", "road bridge"],
  architecture: ["building facade", "architectural design", "modern building", "blueprint", "building model", "design studio", "building interior", "skyscraper"],
  "building-materials": ["bricks", "cement bags", "timber", "steel bars", "building materials yard", "tiles", "sand pile", "construction materials"],

  // — Transport & logistics —
  "road-freight": ["truck", "lorry", "freight truck", "semi-trailer", "cargo truck", "truck fleet", "truck terminal", "delivery truck"],
  shipping: ["cargo ship", "container port", "harbour", "container terminal", "shipping containers", "dock", "port crane", "cargo vessel"],
  "air-freight": ["cargo plane", "air cargo", "freight aircraft", "airport cargo", "cargo terminal", "cargo pallets", "airfreight loader", "cargo hold"],
  "urban-transit": ["bus", "metro train", "tram", "bus station", "subway", "transit station", "city bus", "light rail"],
  warehousing: ["warehouse", "storage racks", "logistics warehouse", "cold storage", "distribution centre", "pallets", "warehouse shelves", "storage facility"],
  courier: ["delivery van", "parcel", "courier truck", "mail van", "packages", "post box", "delivery bike", "parcel boxes"],
  logistics: ["logistics centre", "freight containers", "trucks", "distribution hub", "cargo", "forklift", "warehouse logistics", "shipping containers"],

  // — Technology & media —
  software: ["computer code", "software interface", "laptop screen", "coding screen", "data centre", "server", "source code", "software office"],
  "artificial-intelligence": ["ai chip", "neural network", "server", "data centre", "algorithm", "machine learning", "computer vision", "robot brain"],
  cybersecurity: ["server room", "padlock", "data security", "network cables", "firewall", "security lock", "encryption", "computer security"],
  fintech: ["payment terminal", "credit card", "mobile payment", "atm", "card reader", "digital wallet", "point of sale", "payment app"],
  "e-commerce": ["online shopping", "parcel delivery", "e-commerce warehouse", "shopping cart", "laptop shopping", "delivery boxes", "online store", "package"],
  blockchain: ["blockchain network", "cryptocurrency", "bitcoin", "digital ledger", "server nodes", "crypto coin", "digital asset", "computer network"],
  cloud: ["data centre", "server racks", "cloud servers", "server room", "cloud storage", "network servers", "data servers", "cloud computing"],
  gaming: ["video game console", "game controller", "arcade machine", "gaming setup", "esports arena", "game screen", "joystick", "gaming keyboard"],
  "film-tv": ["film camera", "cinema", "movie set", "television studio", "film reel", "projector", "movie theatre", "broadcast camera"],
  music: ["musical instrument", "guitar", "piano", "recording studio", "drum kit", "concert stage", "microphone", "music studio"],
  publishing: ["printing press", "books", "newspaper", "library shelves", "book stacks", "magazine", "printing factory", "book binding"],
  advertising: ["billboard", "advertising sign", "poster", "digital billboard", "signage", "marketing banner", "bus advertisement", "neon sign"],
  sports: ["stadium", "football pitch", "sports arena", "swimming pool", "tennis court", "running track", "basketball court", "sports field"],

  // — Financial & professional services —
  banking: ["bank building", "atm", "bank vault", "bank counter", "safe", "money", "bank branch", "cash machine"],
  insurance: ["insurance office", "umbrella", "paperwork", "office desk", "safe", "contract documents", "office building", "protection shield"],
  "asset-management": ["asset management office", "stock charts", "financial charts", "trading screens", "portfolio documents", "financial data", "office desk", "wealth management"],
  "capital-markets": ["stock exchange", "trading floor", "stock charts", "financial screens", "ticker board", "trading screens", "market data", "exchange building"],
  "private-equity": ["corporate boardroom", "financial charts", "boardroom", "office desks", "investment", "deal documents", "corporate office", "business office"],
  "treasury-bonds": ["government building", "bond certificates", "treasury building", "financial documents", "bank vault", "money", "bonds", "government treasury"],
  "carbon-credits": ["forest", "wind farm", "solar farm", "carbon offset", "green leaves", "carbon capture", "tree planting", "emissions"],
  lending: ["bank building", "loan documents", "money", "cash", "coins", "contract desk", "payment", "wallet"],
  "litigation-finance": ["courthouse", "gavel", "scales of justice", "law books", "courtroom", "legal documents", "justice statue", "court room"],
  "ip-royalties": ["patent documents", "trademark", "copyright symbol", "certificate", "legal documents", "intellectual property", "document seal", "certificate seal"],
  legal: ["courthouse", "law books", "gavel", "scales of justice", "legal documents", "law office", "courtroom", "justice"],
  accounting: ["calculator", "accounting documents", "spreadsheet", "ledger book", "financial statements", "desk calculator", "balance sheet", "audit papers"],
  consulting: ["consulting office", "whiteboard", "charts", "presentation screen", "office desk", "meeting room", "business charts", "conference room"],
  staffing: ["office cubicles", "office desks", "office chairs", "workplace", "job board", "interview room", "recruitment office", "office interior"],
  "security-services": ["security camera", "fence", "barrier", "alarm system", "control room", "security gate", "cctv", "guard post"],

  // — Consumer & retail —
  retail: ["shopping mall", "retail store", "shop shelves", "checkout counter", "department store", "shop front", "shopping centre", "store display"],
  "consumer-goods": ["supermarket shelves", "packaged goods", "shopping trolley", "product shelves", "grocery shelves", "consumer products", "merchandise", "goods warehouse"],
  "luxury-goods": ["jewellery", "diamond", "luxury watch", "gold jewellery", "handbag", "luxury car", "perfume bottle", "luxury store"],
  hospitality: ["hotel", "hotel lobby", "resort", "hotel room", "swimming pool", "hotel building", "hotel reception", "hotel exterior"],
  tourism: ["beach", "landmark", "resort", "scenic view", "tourist attraction", "mountain", "travel destination", "seaside"],
  restaurants: ["restaurant", "cafe", "dining table", "kitchen", "restaurant interior", "restaurant kitchen", "dining room", "cafe counter"],
  "personal-care": ["cosmetics", "perfume bottles", "skincare products", "beauty products", "soap", "shampoo bottles", "makeup", "cosmetics store"],
  "household-goods": ["home appliances", "refrigerator", "washing machine", "kitchen appliances", "vacuum cleaner", "home goods", "cooker", "household items"],

  // — Healthcare & life sciences —
  healthcare: ["hospital", "clinic", "hospital building", "ambulance", "medical equipment", "operating room", "hospital ward", "medical centre"],
  pharmaceuticals: ["pharmaceutical factory", "pills", "medicine bottles", "pharmacy", "drug packaging", "medicine", "laboratory", "capsules"],
  biotechnology: ["laboratory", "microscope", "dna", "lab equipment", "test tubes", "biotech lab", "petri dish", "research lab"],
  "medical-devices": ["medical equipment", "mri machine", "x-ray machine", "surgical instruments", "hospital equipment", "diagnostic machine", "scanner", "medical scanner"],
  "digital-health": ["health app", "wearable device", "smartwatch", "telehealth", "medical tablet", "health monitor", "digital screen", "medical dashboard"],
  veterinary: ["veterinary clinic", "farm animals", "animal", "veterinary equipment", "dog", "cattle", "animal hospital", "pet clinic"],

  // — Public & social —
  education: ["school", "classroom", "school building", "university", "library", "books", "lecture hall", "campus"],
  government: ["parliament building", "government building", "city hall", "courthouse", "government office", "capitol", "ministry building", "civic building"],
  ngo: ["community centre", "community", "aid supplies", "community hall", "food bank", "donation boxes", "charity", "community garden"],
  postal: ["post office", "mail boxes", "post box", "letters", "postage stamps", "mail sorting", "postal van", "parcels"],
  "general-business": ["office building", "business park", "corporate office", "meeting room", "city skyline", "office block", "business district", "office towers"],
};

/** Lower-case slug used as the concept id / folder name. */
function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Flatten the per-sector seeds into the concept list. Ids are slugified labels;
 * a label that repeats across sectors gets the sector id (and a counter) appended
 * so every concept id stays unique and every folder stays distinct.
 */
function buildLexicon(): ConceptDef[] {
  const used = new Set<string>();
  const out: ConceptDef[] = [];
  for (const [sector, labels] of Object.entries(CONCEPTS_BY_SECTOR)) {
    for (const label of labels) {
      const base = slugify(label);
      let id = base;
      if (used.has(id)) id = `${base}-${sector}`;
      let counter = 2;
      while (used.has(id)) {
        id = `${base}-${sector}-${counter}`;
        counter += 1;
      }
      used.add(id);
      out.push({ id, label, sector });
    }
  }
  return out;
}

/** The full concept lexicon (125 sectors × 8 concepts = 1,000). */
export const CONCEPT_LEXICON: readonly ConceptDef[] = buildLexicon();

/** Every concept id, in lexicon order. */
export const CONCEPT_IDS: readonly string[] = CONCEPT_LEXICON.map((concept) => concept.id);

/** Concept lookup by id. */
export const CONCEPT_BY_ID: Readonly<Record<string, ConceptDef>> = Object.fromEntries(
  CONCEPT_LEXICON.map((concept) => [concept.id, concept]),
);

/** Total concepts in the lexicon. */
export const CONCEPT_TOTAL = CONCEPT_LEXICON.length;

/** How many concepts each sector contributes (8). */
export const CONCEPT_PER_SECTOR = 8;

/** Concept ids grouped by their parent sector id. */
export const CONCEPTS_BY_SECTOR_IDS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(CONCEPTS_BY_SECTOR).map(([sector]) => [
    sector,
    CONCEPT_LEXICON.filter((concept) => concept.sector === sector).map((concept) => concept.id),
  ]),
);

/** True when `value` is a known concept id. */
export function isConcept(value: string): boolean {
  return Object.prototype.hasOwnProperty.call(CONCEPT_BY_ID, value);
}
