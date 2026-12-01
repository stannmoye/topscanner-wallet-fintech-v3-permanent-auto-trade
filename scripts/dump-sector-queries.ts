/**
 * Prints the sector taxonomy as JSON (id, label, keywords) for the offline
 * photo fetcher (`scripts/fetch-sector-photos.py`). Keeps the taxonomy in one
 * place — `shared/sector-art.ts` — instead of duplicating it in Python.
 *
 *   node --import tsx scripts/dump-sector-queries.ts > /tmp/sectors.json
 */
import { SECTOR_ART_DEFS } from "../shared/sector-art";

process.stdout.write(
  JSON.stringify(SECTOR_ART_DEFS.map((def) => [def.id, def.label, def.keywords])),
);
