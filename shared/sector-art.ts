/**
 * Sector art library — the shared taxonomy + mapping "math" that decides which
 * sector image a catalogue record should use.
 *
 * This module is deliberately environment-neutral (no Node-only imports) so the
 * server, the admin console and the customer browser can all resolve the same
 * image for the same industry without shipping any bitmap assets logic. The
 * actual image files are real photographs fetched offline from Wikimedia
 * Commons by `scripts/fetch-sector-photos.py` into
 * `client/public/assets/sector-photos/<sector>/<n>.webp`
 * (served at `/assets/sector-photos/...`).
 *
 * The catalogue desks (tender, cooperate dept, agro, green energy, carbon, IP,
 * lending, litigation, treasury, music and the admin company catalogue) each
 * carry an industry/sector string; `resolveSectorArtForIndustry` turns that text
 * (plus an optional per-record seed such as the catalogue id) into a stable
 * `{ sector, index, src }` so a customer sees the *same* picture for a record on
 * every render, while two different records of the same industry receive
 * different pictures so repeats are never noticeable.
 */

import {
  SECTOR_PHOTO_COUNTRY_COUNTS,
  SECTOR_PHOTO_COUNTRY_ROOT,
  SECTOR_PHOTO_COUNTRY_TOTAL,
  SECTOR_PHOTO_COUNTS,
  SECTOR_PHOTO_ROOT,
  SECTOR_PHOTO_TOTAL,
} from "./sector-photo-counts";

export type SectorArtGlyph =
  | "plane" | "building" | "chip" | "cow" | "wheat" | "seed" | "apple" | "grape"
  | "coffee" | "milk" | "egg" | "fish" | "flower" | "flask" | "tractor" | "factory"
  | "store" | "tree" | "sapling" | "recycle" | "droplet" | "sun" | "turbine" | "water"
  | "battery" | "grid" | "bulb" | "derrick" | "pickaxe" | "atom" | "gem" | "brick"
  | "box" | "shirt" | "chair" | "rocket" | "car" | "ship" | "train" | "gear"
  | "robot" | "ball" | "crane" | "house" | "truck" | "container" | "code" | "brain"
  | "lock" | "card" | "cart" | "cloud" | "film" | "music" | "book" | "bank"
  | "umbrella" | "chart" | "bond" | "leaf" | "scale" | "calculator" | "briefcase" | "users"
  | "shield" | "cross" | "pill" | "dna" | "gradcap" | "landmark" | "postal" | "heart"
  | "bolt" | "megaphone";

export type SectorArtPalette =
  | "green" | "emerald" | "teal" | "cyan" | "blue" | "indigo" | "violet" | "purple"
  | "magenta" | "pink" | "rose" | "red" | "orange" | "amber" | "gold" | "lime"
  | "olive" | "brown" | "slate" | "steel" | "charcoal";

type SectorArtDef = {
  id: string;
  label: string;
  glyph: SectorArtGlyph;
  palette: SectorArtPalette;
  /** Lower-cased substrings used to classify a free-text industry string. */
  keywords: string[];
};

/**
 * The sector taxonomy. Deliberately broad so that every catalogue desk the
 * platform ships (agro, carbon, green energy, lending, IP, litigation, music,
 * treasury, cooperate dept, tender) maps onto a sector that already has art.
 * Order matters for classification: more specific sectors are listed first and
 * `general-business` is the catch-all last.
 */
export const SECTOR_ART_DEFS: readonly SectorArtDef[] = [
  // — Agriculture & food —
  { id: "grains", label: "Grains & Cereals", glyph: "wheat", palette: "amber", keywords: ["grain", "cereal", "wheat", "maize", "corn", "rice", "barley", "sorghum", "millet", "oats"] },
  { id: "oilseeds", label: "Oilseeds & Vegetable Oils", glyph: "seed", palette: "olive", keywords: ["oilseed", "soybean", "soy", "rapeseed", "canola", "palm oil", "groundnut", "sunflower seed"] },
  { id: "pulses", label: "Pulses & Legumes", glyph: "seed", palette: "brown", keywords: ["pulse", "lentil", "chickpea", "legume", "beans", "peas"] },
  { id: "vegetables", label: "Vegetables & Fresh Produce", glyph: "apple", palette: "lime", keywords: ["vegetable", "tomato", "onion", "potato", "leafy", "fresh produce"] },
  { id: "fruit-nuts", label: "Fruit & Nuts", glyph: "apple", palette: "rose", keywords: ["fruit", "orchard", "nuts", "banana", "mango", "citrus", "berry", "avocado", "cashew"] },
  { id: "viticulture", label: "Viticulture & Wine", glyph: "grape", palette: "purple", keywords: ["wine", "vineyard", "viticulture", "grape", "winery"] },
  { id: "sugar", label: "Sugar & Sweeteners", glyph: "seed", palette: "pink", keywords: ["sugar", "sugarcane", "sugar beet", "sweetener", "molasses"] },
  { id: "beverage-crops", label: "Tea, Coffee & Beverage Crops", glyph: "coffee", palette: "brown", keywords: ["coffee", "tea", "cocoa", "cacao", "beverage crop"] },
  { id: "fibre-crops", label: "Fibre Crops", glyph: "shirt", palette: "steel", keywords: ["cotton", "jute", "hemp", "flax", "sisal", "fibre crop", "fiber crop"] },
  { id: "livestock", label: "Livestock & Ranching", glyph: "cow", palette: "brown", keywords: ["livestock", "cattle", "beef", "ranch", "sheep", "goat", "pasture", "grazing", "meat", "herd"] },
  { id: "dairy", label: "Dairy", glyph: "milk", palette: "slate", keywords: ["dairy", "milk", "cheese", "cream", "butter", "yoghurt", "yogurt"] },
  { id: "poultry", label: "Poultry & Eggs", glyph: "egg", palette: "amber", keywords: ["poultry", "chicken", "eggs", "broiler", "layer", "turkey", "duck"] },
  { id: "aquaculture", label: "Aquaculture & Fisheries", glyph: "fish", palette: "cyan", keywords: ["aquaculture", "fishery", "fisheries", "fish", "shrimp", "salmon", "tilapia", "hatchery", "seafood"] },
  { id: "floriculture", label: "Floriculture & Horticulture", glyph: "flower", palette: "magenta", keywords: ["floriculture", "flower", "horticulture", "nursery", "ornamental", "cut flower"] },
  { id: "agri-inputs", label: "Agri Inputs & Crop Protection", glyph: "flask", palette: "green", keywords: ["fertiliser", "fertilizer", "agrochemical", "crop protection", "agri input", "pesticide"] },
  { id: "farm-machinery", label: "Farm Machinery & Equipment", glyph: "tractor", palette: "red", keywords: ["tractor", "harvester", "farm machinery", "farm equipment", "implement", "plough", "plow"] },
  { id: "agritech", label: "AgriTech & Precision Agriculture", glyph: "chip", palette: "emerald", keywords: ["agritech", "precision agriculture", "agri drone", "farm software", "soil sensor"] },
  { id: "agri-processing", label: "Food Processing & Value-Add", glyph: "factory", palette: "orange", keywords: ["food processing", "mill", "milling", "bakery", "cannery", "brewery", "food manufacturer", "value-add"] },
  { id: "food-retail", label: "Food & Grocery Retail", glyph: "store", palette: "green", keywords: ["grocery", "supermarket", "food retail", "convenience store", "food market"] },

  // — Forestry & environment —
  { id: "forestry", label: "Forestry & Timber", glyph: "tree", palette: "green", keywords: ["forestry", "timber", "logging", "hardwood", "softwood", "sawmill"] },
  { id: "forest-conservation", label: "Forest Conservation (REDD+)", glyph: "tree", palette: "emerald", keywords: ["forest conservation", "redd", "deforestation", "forest protection", "canopy"] },
  { id: "reforestation", label: "Afforestation & Reforestation", glyph: "sapling", palette: "lime", keywords: ["reforestation", "afforestation", "tree planting", "woodland"] },
  { id: "soil-carbon", label: "Soil Carbon & Regenerative Agriculture", glyph: "sapling", palette: "brown", keywords: ["soil carbon", "regenerative", "cover crop", "no-till", "agroforestry", "soil organic"] },
  { id: "blue-carbon", label: "Blue Carbon & Mangroves", glyph: "water", palette: "cyan", keywords: ["blue carbon", "mangrove", "seagrass", "salt marsh", "coastal wetland"] },
  { id: "environmental-services", label: "Environmental Services", glyph: "recycle", palette: "emerald", keywords: ["environmental", "remediation", "ecology", "conservation services"] },
  { id: "waste-management", label: "Waste & Recycling", glyph: "recycle", palette: "green", keywords: ["waste", "recycling", "landfill", "compost", "anaerobic", "circular economy", "refuse"] },
  { id: "water-utilities", label: "Water & Sanitation", glyph: "droplet", palette: "blue", keywords: ["water", "sanitation", "wastewater", "desalination", "aquifer", "water supply"] },

  // — Energy —
  { id: "solar", label: "Solar Power", glyph: "sun", palette: "gold", keywords: ["solar", "photovoltaic", "solar farm", "pv panel"] },
  { id: "wind", label: "Wind Power", glyph: "turbine", palette: "cyan", keywords: ["wind", "wind turbine", "offshore wind", "onshore wind"] },
  { id: "hydropower", label: "Hydropower", glyph: "water", palette: "blue", keywords: ["hydropower", "hydro", "dam", "reservoir", "run-of-river"] },
  { id: "geothermal", label: "Geothermal", glyph: "bulb", palette: "red", keywords: ["geothermal"] },
  { id: "marine-energy", label: "Tidal & Wave Energy", glyph: "water", palette: "teal", keywords: ["tidal", "wave energy", "marine energy", "ocean energy"] },
  { id: "bioenergy", label: "Biomass & Bioenergy", glyph: "leaf", palette: "olive", keywords: ["biomass", "bioenergy", "biogas", "wood pellet"] },
  { id: "battery-storage", label: "Battery & Energy Storage", glyph: "battery", palette: "indigo", keywords: ["battery", "energy storage", "grid storage", "li-ion", "lithium"] },
  { id: "hydrogen", label: "Green Hydrogen & Fuels", glyph: "battery", palette: "cyan", keywords: ["hydrogen", "electrolyser", "ammonia", "green fuel"] },
  { id: "grid-infrastructure", label: "Grid & Transmission", glyph: "grid", palette: "indigo", keywords: ["grid", "transmission", "distribution network", "substation", "power line"] },
  { id: "energy-efficiency", label: "Energy Efficiency & Retrofit", glyph: "bulb", palette: "gold", keywords: ["energy efficiency", "retrofit", "insulation", "led lighting"] },
  { id: "ev-charging", label: "EV Charging Networks", glyph: "bolt", palette: "emerald", keywords: ["ev charging", "electric vehicle charging", "charge point", "charging network"] },
  { id: "oil-gas", label: "Oil & Gas", glyph: "derrick", palette: "charcoal", keywords: ["oil", "gas", "petroleum", "upstream", "downstream", "refinery", "drilling", "lng"] },
  { id: "coal", label: "Coal", glyph: "pickaxe", palette: "charcoal", keywords: ["coal", "thermal coal"] },
  { id: "nuclear", label: "Nuclear Power", glyph: "atom", palette: "indigo", keywords: ["nuclear", "reactor", "uranium", "fission"] },
  { id: "utilities", label: "Power & Utilities", glyph: "bolt", palette: "gold", keywords: ["utility", "utilities", "electric utility", "power utility", "ipp"] },

  // — Mining & materials —
  { id: "gold-mining", label: "Gold & Precious Metals", glyph: "gem", palette: "gold", keywords: ["gold", "silver", "platinum", "precious metal", "bullion"] },
  { id: "metals-mining", label: "Metals & Minerals Mining", glyph: "pickaxe", palette: "charcoal", keywords: ["mining", "minerals", "metals", "ore", "copper", "bauxite", "iron ore", "zinc", "nickel"] },
  { id: "quarrying", label: "Quarrying & Aggregates", glyph: "gem", palette: "slate", keywords: ["quarry", "aggregate", "sand", "gravel", "crushed stone"] },
  { id: "steel", label: "Iron, Steel & Metallurgy", glyph: "brick", palette: "steel", keywords: ["steel", "iron", "metallurgy", "smelting", "foundry", "rolling mill"] },
  { id: "cement", label: "Cement & Concrete", glyph: "brick", palette: "slate", keywords: ["cement", "concrete", "clinker", "ready-mix"] },
  { id: "chemicals", label: "Chemicals & Petrochemicals", glyph: "flask", palette: "violet", keywords: ["chemical", "petrochemical", "specialty chemical", "polymer resin"] },
  { id: "plastics", label: "Plastics & Rubber", glyph: "box", palette: "violet", keywords: ["plastic", "rubber", "injection moulding", "injection molding"] },
  { id: "textiles", label: "Textiles & Apparel", glyph: "shirt", palette: "rose", keywords: ["textile", "apparel", "garment", "clothing", "fabric", "weaving", "spinning"] },
  { id: "wood-products", label: "Wood & Paper Products", glyph: "tree", palette: "brown", keywords: ["wood", "paper", "pulp", "plywood", "panel board"] },
  { id: "furniture", label: "Furniture & Fixtures", glyph: "chair", palette: "brown", keywords: ["furniture", "fixtures", "joinery", "upholstery", "furnishing"] },
  { id: "glass-ceramics", label: "Glass & Ceramics", glyph: "brick", palette: "teal", keywords: ["glass", "ceramic", "porcelain", "tile", "flat glass", "tableware"] },

  // — Industrials & manufacturing —
  { id: "aerospace", label: "Aerospace & Aviation", glyph: "plane", palette: "indigo", keywords: ["aerospace", "aviation", "aircraft", "airplane", "aeroplane", "airline", "avionics", "airport", "plane"] },
  { id: "defence", label: "Defence & Security", glyph: "rocket", palette: "charcoal", keywords: ["defence", "defense", "military", "armament", "weapons system"] },
  { id: "automotive", label: "Automotive & Vehicles", glyph: "car", palette: "red", keywords: ["automotive", "automobile", "car", "vehicle", "auto component", "oem"] },
  { id: "shipbuilding", label: "Shipbuilding & Marine Engineering", glyph: "ship", palette: "blue", keywords: ["shipbuilding", "shipyard", "marine engineering", "vessel"] },
  { id: "rail", label: "Rail & Rolling Stock", glyph: "train", palette: "slate", keywords: ["rail", "railway", "rolling stock", "locomotive", "rail track"] },
  { id: "machinery", label: "Industrial Machinery", glyph: "gear", palette: "steel", keywords: ["machinery", "machine tool", "industrial equipment", "heavy machinery", "pump"] },
  { id: "electronics", label: "Electronics & Semiconductors", glyph: "chip", palette: "indigo", keywords: ["electronics", "semiconductor", "chip", "wafer", "pcb", "printed circuit"] },
  { id: "computing", label: "Computing & IT Hardware", glyph: "chip", palette: "cyan", keywords: ["computing", "computer", "hardware", "it hardware", "server hardware"] },
  { id: "telecom", label: "Telecommunications", glyph: "grid", palette: "blue", keywords: ["telecom", "telecommunications", "mobile network", "broadband", "5g", "wireless"] },
  { id: "robotics", label: "Robotics & Automation", glyph: "robot", palette: "violet", keywords: ["robotics", "automation", "industrial robot", "cobot"] },
  { id: "packaging", label: "Packaging", glyph: "box", palette: "orange", keywords: ["packaging", "container", "carton", "labelling", "labeling"] },
  { id: "sporting-goods", label: "Toys, Sport & Leisure Goods", glyph: "ball", palette: "orange", keywords: ["toys", "toy", "sporting goods", "sports goods", "play equipment", "leisure"] },

  // — Construction & real estate —
  { id: "construction", label: "Construction & Civil Engineering", glyph: "crane", palette: "orange", keywords: ["construction", "civil engineering", "building contractor", "public works engineering"] },
  { id: "real-estate", label: "Real Estate & Property", glyph: "building", palette: "teal", keywords: ["real estate", "property", "realty", "commercial property", "residential property"] },
  { id: "mortgage", label: "Mortgage & Home Finance", glyph: "house", palette: "green", keywords: ["mortgage", "home loan", "housing finance"] },
  { id: "infrastructure", label: "Infrastructure", glyph: "crane", palette: "slate", keywords: ["infrastructure", "roads", "bridge", "tunnel", "public infrastructure"] },
  { id: "architecture", label: "Architecture & Design Services", glyph: "building", palette: "violet", keywords: ["architecture", "architect", "interior design", "design services"] },
  { id: "building-materials", label: "Building Materials", glyph: "brick", palette: "brown", keywords: ["building material", "building materials", "construction material"] },

  // — Transport & logistics —
  { id: "road-freight", label: "Road Freight & Trucking", glyph: "truck", palette: "steel", keywords: ["road freight", "trucking", "haulage", "lorry", "freight road"] },
  { id: "shipping", label: "Shipping & Ports", glyph: "ship", palette: "blue", keywords: ["shipping", "port", "maritime", "container terminal"] },
  { id: "air-freight", label: "Air Cargo & Logistics", glyph: "plane", palette: "cyan", keywords: ["air freight", "air cargo", "logistics flight", "express air"] },
  { id: "urban-transit", label: "Urban Transit", glyph: "train", palette: "teal", keywords: ["transit", "mass transit", "bus", "metro", "tram", "public transport"] },
  { id: "warehousing", label: "Warehousing & Cold Chain", glyph: "container", palette: "slate", keywords: ["warehousing", "warehouse", "cold chain", "storage", "distribution centre", "distribution center"] },
  { id: "courier", label: "Courier & Last-Mile Delivery", glyph: "truck", palette: "orange", keywords: ["courier", "last mile", "parcel", "express delivery", "delivery service"] },
  { id: "logistics", label: "Logistics & Supply Chain", glyph: "container", palette: "blue", keywords: ["logistics", "supply chain", "freight forwarding", "3pl"] },

  // — Technology & media —
  { id: "software", label: "Software & SaaS", glyph: "code", palette: "indigo", keywords: ["software", "saas", "enterprise software", "application platform"] },
  { id: "artificial-intelligence", label: "AI & Data", glyph: "brain", palette: "violet", keywords: ["ai", "artificial intelligence", "machine learning", "data analytics", "data science"] },
  { id: "cybersecurity", label: "Cybersecurity", glyph: "lock", palette: "red", keywords: ["cybersecurity", "cyber security", "infosec", "information security", "ransomware"] },
  { id: "fintech", label: "FinTech & Payments", glyph: "card", palette: "emerald", keywords: ["fintech", "payments", "digital wallet", "neobank", "payment gateway"] },
  { id: "e-commerce", label: "E-commerce & Marketplaces", glyph: "cart", palette: "orange", keywords: ["e-commerce", "ecommerce", "online retail", "marketplace", "internet retail"] },
  { id: "blockchain", label: "Blockchain & Digital Assets", glyph: "card", palette: "violet", keywords: ["blockchain", "crypto", "digital asset", "web3", "defi", "cryptocurrency"] },
  { id: "cloud", label: "Cloud & Data Centres", glyph: "cloud", palette: "cyan", keywords: ["cloud", "data centre", "data center", "hosting", "iaas", "colocation"] },
  { id: "gaming", label: "Gaming & Esports", glyph: "ball", palette: "violet", keywords: ["gaming", "video game", "esports", "game studio"] },
  { id: "film-tv", label: "Film, TV & Streaming", glyph: "film", palette: "rose", keywords: ["film", "television", "streaming", "cinema", "broadcast", "tv production"] },
  { id: "music", label: "Music & Entertainment", glyph: "music", palette: "magenta", keywords: ["music", "entertainment", "record label", "concert", "music publishing"] },
  { id: "publishing", label: "Publishing & Print Media", glyph: "book", palette: "brown", keywords: ["publishing", "book", "newspaper", "magazine", "print media"] },
  { id: "advertising", label: "Advertising & Marketing", glyph: "megaphone", palette: "orange", keywords: ["advertising", "marketing", "media agency", "branding", "adtech"] },
  { id: "sports", label: "Sports & Events", glyph: "ball", palette: "gold", keywords: ["sports", "stadium", "tournament", "sporting event", "arena"] },

  // — Financial & professional services —
  { id: "banking", label: "Banking", glyph: "bank", palette: "emerald", keywords: ["bank", "banking", "retail bank", "commercial bank"] },
  { id: "insurance", label: "Insurance & Reinsurance", glyph: "umbrella", palette: "blue", keywords: ["insurance", "reinsurance", "underwriting", "insurer"] },
  { id: "asset-management", label: "Asset Management", glyph: "chart", palette: "emerald", keywords: ["asset management", "fund management", "portfolio", "wealth management"] },
  { id: "capital-markets", label: "Capital Markets & Exchanges", glyph: "chart", palette: "indigo", keywords: ["capital market", "stock exchange", "broker", "securities", "trading"] },
  { id: "private-equity", label: "Private Equity & Venture Capital", glyph: "chart", palette: "violet", keywords: ["private equity", "venture capital", "investment fund", "buyout"] },
  { id: "treasury-bonds", label: "Government Bonds & Treasury", glyph: "bond", palette: "gold", keywords: ["treasury", "bond", "government bond", "sovereign", "debt security", "note issuance", "bill issuance"] },
  { id: "carbon-credits", label: "Carbon Credits", glyph: "leaf", palette: "emerald", keywords: ["carbon credit", "carbon offset", "carbon market", "emission credit", "carbon"] },
  { id: "lending", label: "Lending & Credit", glyph: "card", palette: "emerald", keywords: ["lending", "loan", "credit", "borrowing", "disbursement"] },
  { id: "litigation-finance", label: "Litigation Finance", glyph: "scale", palette: "charcoal", keywords: ["litigation", "legal claim", "lawsuit", "dispute finance", "arbitration"] },
  { id: "ip-royalties", label: "IP & Royalties", glyph: "gem", palette: "purple", keywords: ["intellectual property", "patent", "trademark", "royalty", "royalties", "licensing", "copyright"] },
  { id: "legal", label: "Legal Services", glyph: "scale", palette: "slate", keywords: ["legal", "law firm", "attorney", "solicitor"] },
  { id: "accounting", label: "Accounting & Audit", glyph: "calculator", palette: "steel", keywords: ["accounting", "audit", "tax", "bookkeeping", "advisory"] },
  { id: "consulting", label: "Management Consulting", glyph: "briefcase", palette: "indigo", keywords: ["consulting", "management consulting", "advisory services", "strategy"] },
  { id: "staffing", label: "Staffing & HR Services", glyph: "users", palette: "teal", keywords: ["staffing", "recruitment", "human resources", "employment agency", "hr services"] },
  { id: "security-services", label: "Security & Facilities", glyph: "shield", palette: "charcoal", keywords: ["security services", "facilities management", "guarding"] },

  // — Consumer & retail —
  { id: "retail", label: "Retail & Department Stores", glyph: "store", palette: "rose", keywords: ["retail", "department store", "shops", "merchandise"] },
  { id: "consumer-goods", label: "Consumer Packaged Goods", glyph: "box", palette: "orange", keywords: ["consumer goods", "packaged goods", "fast moving consumer"] },
  { id: "luxury-goods", label: "Luxury Goods", glyph: "gem", palette: "gold", keywords: ["luxury", "premium brand", "jewellery", "jewelry", "high-end"] },
  { id: "hospitality", label: "Hospitality & Hotels", glyph: "building", palette: "teal", keywords: ["hospitality", "hotel", "resort", "accommodation"] },
  { id: "tourism", label: "Travel & Tourism", glyph: "plane", palette: "cyan", keywords: ["tourism", "travel", "tour operator", "destination"] },
  { id: "restaurants", label: "Restaurants & Food Service", glyph: "store", palette: "red", keywords: ["restaurant", "food service", "catering", "dining"] },
  { id: "personal-care", label: "Beauty & Personal Care", glyph: "flower", palette: "pink", keywords: ["beauty", "cosmetics", "personal care", "skincare", "fragrance"] },
  { id: "household-goods", label: "Household Goods & Appliances", glyph: "box", palette: "teal", keywords: ["household goods", "home appliance", "cleaning products", "homeware"] },

  // — Healthcare & life sciences —
  { id: "healthcare", label: "Healthcare Providers", glyph: "cross", palette: "red", keywords: ["healthcare", "health care", "hospital", "clinic", "medical care"] },
  { id: "pharmaceuticals", label: "Pharmaceuticals", glyph: "pill", palette: "blue", keywords: ["pharmaceutical", "pharma", "drug", "medicine", "biopharma"] },
  { id: "biotechnology", label: "Biotechnology & Life Sciences", glyph: "dna", palette: "emerald", keywords: ["biotech", "biotechnology", "life science", "genomics"] },
  { id: "medical-devices", label: "Medical Devices & Diagnostics", glyph: "cross", palette: "cyan", keywords: ["medical device", "diagnostics", "implant", "medical equipment"] },
  { id: "digital-health", label: "Digital Health & Telehealth", glyph: "chip", palette: "teal", keywords: ["digital health", "telehealth", "healthtech", "e-health"] },
  { id: "veterinary", label: "Veterinary & Animal Health", glyph: "cow", palette: "brown", keywords: ["veterinary", "animal health", "pet care"] },

  // — Public & social —
  { id: "education", label: "Education & Training", glyph: "gradcap", palette: "indigo", keywords: ["education", "training", "school", "edtech", "learning", "university"] },
  { id: "government", label: "Government & Public Administration", glyph: "building", palette: "slate", keywords: ["government", "public administration", "municipal", "federal", "ministry"] },
  { id: "ngo", label: "Non-Profit & Social Impact", glyph: "heart", palette: "rose", keywords: ["ngo", "non-profit", "nonprofit", "charity", "social impact", "foundation"] },
  { id: "postal", label: "Postal & Public Services", glyph: "briefcase", palette: "red", keywords: ["postal", "post office", "mail service"] },
  { id: "general-business", label: "General Business", glyph: "briefcase", palette: "slate", keywords: ["business", "general", "corporate", "company", "services", "tender", "supply", "procurement"] },
];

/** Every sector id, in taxonomy order. */
export const SECTOR_ART_SECTORS: readonly string[] = SECTOR_ART_DEFS.map((def) => def.id);

export type SectorArtSector = (typeof SECTOR_ART_DEFS)[number]["id"];

/** The catch-all sector — always present, always last. */
export const SECTOR_ART_FALLBACK = "general-business";

/** Human label for a sector id. */
export const SECTOR_ART_LABELS: Record<string, string> = Object.fromEntries(
  SECTOR_ART_DEFS.map((def) => [def.id, def.label]),
);

/** Glyph key for a sector id (used by the offline generator). */
export const SECTOR_ART_GLYPHS: Record<string, SectorArtGlyph> = Object.fromEntries(
  SECTOR_ART_DEFS.map((def) => [def.id, def.glyph]),
);

/** Palette key for a sector id (used by the offline generator). */
export const SECTOR_ART_PALETTES: Record<string, SectorArtPalette> = Object.fromEntries(
  SECTOR_ART_DEFS.map((def) => [def.id, def.palette]),
);

/** Public URL prefix under which the photos are served. */
export const SECTOR_ART_ROOT = SECTOR_PHOTO_ROOT;

/**
 * The library target — how many photos we aim to ship per sector (~10,000 in
 * total). The *actual* number per sector is `sectorPhotoCount(sector)`; a few
 * niche sectors may ship fewer than the target.
 */
export const SECTOR_ART_PER_SECTOR = 80;

/** Total number of photos actually shipped across the whole library. */
export const SECTOR_ART_TOTAL = SECTOR_PHOTO_TOTAL;

/** How many photos a sector ships (0 when the sector has no library folder). */
export function sectorPhotoCount(sector: string | null | undefined): number {
  const count = SECTOR_PHOTO_COUNTS[String(sector || "")];
  return count && count > 0 ? count : 0;
}

/** Resolve a sector id to its safe id + photo count, falling back when empty. */
function sectorWithCount(sector: string | null | undefined): { sector: SectorArtSector; count: number } {
  let safe = isSectorArtSector(String(sector || "")) ? (sector as SectorArtSector) : SECTOR_ART_FALLBACK;
  let count = sectorPhotoCount(safe);
  if (count <= 0) {
    safe = SECTOR_ART_FALLBACK;
    count = sectorPhotoCount(safe) || 1;
  }
  return { sector: safe, count };
}

/** FNV-1a 32-bit hash — stable across server, admin and browser. */
export function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function isSectorArtSector(value: string): value is SectorArtSector {
  return Object.prototype.hasOwnProperty.call(SECTOR_ART_LABELS, value);
}

/**
 * Classify a free-text industry/sector string to a sector id. The first
 * taxonomy entry whose keyword appears in the text wins, so the ordering of
 * `SECTOR_ART_DEFS` (specific → general) decides ties. Unknown text falls back
 * to `general-business`.
 */
export function classifyIndustrySector(industry: string | null | undefined): SectorArtSector {
  const haystack = String(industry || "").toLowerCase();
  if (!haystack.trim()) return SECTOR_ART_FALLBACK;
  for (const def of SECTOR_ART_DEFS) {
    for (const keyword of def.keywords) {
      if (haystack.includes(keyword)) return def.id;
    }
  }
  return SECTOR_ART_FALLBACK;
}

/**
 * The "math": pick a stable image index in `[0, SECTOR_ART_PER_SECTOR)` from an
 * industry string plus an optional per-record seed (e.g. the catalogue id).
 *
 * The index is `(hash(industry) + hash(industry + seed)) mod N`, where `N` is
 * the number of photos the industry's sector actually ships. Because the first
 * term gives each industry its own fixed offset and the second spreads
 * successive seeds across the whole range, records of one industry rotate
 * through distinct photos (repeats are far apart and unnoticeable) while the
 * same industry+seed always resolves to the same photo.
 */
export function sectorArtIndexFor(industry: string | null | undefined, seed?: string | number | null): number {
  const normalized = String(industry || "").trim().toLowerCase();
  const { count } = sectorWithCount(classifyIndustrySector(industry));
  const base = hashString(normalized);
  const spread = hashString(`${normalized}\u0000${seed ?? ""}`);
  return (base + spread) % count;
}

/** Public URL for one photo in the sector library. */
export function sectorArtSrc(sector: string, index: number): string {
  const resolved = sectorWithCount(sector);
  const count = resolved.count;
  const safeIndex = ((Math.trunc(index) % count) + count) % count;
  return `${SECTOR_ART_ROOT}/${resolved.sector}/${safeIndex}.webp`;
}

export type SectorArtResolution = {
  sector: SectorArtSector;
  index: number;
  src: string;
};

/** Resolve the stable sector photo for an industry string and an optional seed. */
export function resolveSectorArtForIndustry(
  industry: string | null | undefined,
  seed?: string | number | null,
): SectorArtResolution {
  const { sector } = sectorWithCount(classifyIndustrySector(industry));
  const index = sectorArtIndexFor(industry, seed);
  return { sector, index, src: sectorArtSrc(sector, index) };
}

/** Resolve the stable sector photo for an explicit sector id and an optional seed. */
export function resolveSectorArtForSector(
  sector: string | null | undefined,
  seed?: string | number | null,
): SectorArtResolution {
  const resolved = sectorWithCount(sector);
  const normalized = resolved.sector.toLowerCase();
  const base = hashString(normalized);
  const spread = hashString(`${normalized}\u0000${seed ?? ""}`);
  const index = (base + spread) % resolved.count;
  return { sector: resolved.sector, index, src: sectorArtSrc(resolved.sector, index) };
}

/* --------------------------- Country photo layer --------------------------- */

/** Public URL prefix under which the country photos are served. */
export const SECTOR_ART_COUNTRY_ROOT = SECTOR_PHOTO_COUNTRY_ROOT;

/** The library target — how many photos we aim to ship per country (~12). */
export const SECTOR_ART_COUNTRY_PER = 12;

/** Total number of country photos actually shipped across the whole library. */
export const SECTOR_ART_COUNTRY_TOTAL = SECTOR_PHOTO_COUNTRY_TOTAL;

/** How many photos a country ships (0 when the country has no library folder). */
export function countryPhotoCount(country: string | null | undefined): number {
  const code = String(country || "").trim().toUpperCase();
  const count = SECTOR_PHOTO_COUNTRY_COUNTS[code];
  return count && count > 0 ? count : 0;
}

/** Public URL for one photo in the country library, or null when the code is unknown. */
export function countryArtSrc(country: string, index: number): string | null {
  const code = String(country || "").trim().toUpperCase();
  const count = countryPhotoCount(code);
  if (!count) return null;
  const safeIndex = ((Math.trunc(index) % count) + count) % count;
  return `${SECTOR_ART_COUNTRY_ROOT}/${code}/${safeIndex}.webp`;
}

export type CountryArtResolution = {
  /** ISO 3166-1 alpha-2 code. */
  code: string;
  index: number;
  src: string;
};

/**
 * Resolve the stable country photo for a record's country code and an optional
 * seed. Returns null when the code has no country photo pool (unknown codes and
 * the `XX` global placeholder), so the card simply omits the country band.
 */
export function resolveCountryArt(
  country: string | null | undefined,
  seed?: string | number | null,
): CountryArtResolution | null {
  const code = String(country || "").trim().toUpperCase();
  const count = countryPhotoCount(code);
  if (!count) return null;
  const base = hashString(code);
  const spread = hashString(`${code}\u0000${seed ?? ""}`);
  const index = (base + spread) % count;
  return { code, index, src: countryArtSrc(code, index)! };
}

export type RecordArtResolution = SectorArtResolution & {
  /** The country photo for the record's country, or null when there is none. */
  country: CountryArtResolution | null;
};

/**
 * Resolve both halves of a catalogue card's imagery in one call: the sharp
 * sector photo for the record's industry and the country-matched photo for the
 * record's country. The country half is null (and the card omits its country
 * band) for unknown or global country codes.
 */
export function resolveRecordArt(
  industry: string | null | undefined,
  seed?: string | number | null,
  country?: string | null,
): RecordArtResolution {
  return {
    ...resolveSectorArtForIndustry(industry, seed),
    country: resolveCountryArt(country, seed),
  };
}
