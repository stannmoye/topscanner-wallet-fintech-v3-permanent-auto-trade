import type { NormalizedTender, TenderProvider } from "./provider";
import { samGovProvider, normaliseSamGovOpportunity } from "./adapters/sam-gov";
import { findATenderProvider, normaliseFindATenderRelease } from "./adapters/find-a-tender";
import { canadaBuysProvider, normaliseCanadaBuysRow } from "./adapters/canada-buys";
import { oeffentlichevergabeProvider, normaliseOeffentlichevergabeRelease } from "./adapters/oeffentlichevergabe";
import { boampProvider, normaliseBoampRecord } from "./adapters/boamp";
import { tendernedProvider, normaliseTenderNedPublication } from "./adapters/tenderned";
import { placspProvider, normalisePlacspEntry } from "./adapters/placsp";
import { ezamowieniaProvider, normaliseEzamowieniaNotice } from "./adapters/ezamowienia";
import { udbudProvider, normaliseUdbudNotice } from "./adapters/udbud";
import { simapProvider, normaliseSimapProject } from "./adapters/simap";
import { austenderProvider, normaliseAustenderRelease } from "./adapters/austender";
import { ppipProvider, normalisePpipTender } from "./adapters/ppip";
import { zaEtendersProvider, normaliseZaEtendersRelease } from "./adapters/za-etenders";
import { ghanepsProvider, normaliseGhanepsRow } from "./adapters/ghaneps";
import { tedProvider, normaliseTedNotice } from "./adapters/ted";
import { tedCountryProvider } from "./adapters/ted-country";
import { worldBankProvider, normaliseWorldBankNotice } from "./adapters/world-bank";
import { prozorroProvider, normaliseProzorroTender } from "./adapters/prozorro";
import { pncpProvider, normalisePncpContratacao } from "./adapters/pncp";
import { mercadoPublicoProvider, normaliseChileMercadoPublico } from "./adapters/mercado-publico";
import { secopIiProvider, normaliseSecopIiProcess } from "./adapters/secop-ii";
import { konepsProvider, normaliseKonepsNotice } from "./adapters/koneps";
import { goszakupProvider, normaliseGoszakupRelease } from "./adapters/goszakup";
import { kkjProvider, normaliseKkjRow } from "./adapters/kkj";
import { philgepsProvider, normalisePhilgepsRow } from "./adapters/philgeps";
import { muasamcongProvider, normaliseMuasamcongRow } from "./adapters/muasamcong";
import { eprocureBdProvider, normaliseEprocureBdRow } from "./adapters/eprocure-bd";
import { pakistanEpmsProvider, normalisePakistanEpmsRow } from "./adapters/pakistan-epms";
import { undpProvider, normaliseUndpNotice, type UndpNoticeRow } from "./adapters/undp";
import { paraguayDncpProvider, normaliseParaguayDncpRecord } from "./adapters/paraguay-dncp";

/**
 * Tender Bid — adapter registry.
 *
 * Maps a `tender_sources.adapter` value to its provider (how to fetch a page)
 * and its normaliser (how to turn one raw source item into a `NormalizedTender`).
 * Keeping the two together means a new source is one self-contained entry here,
 * and the ingestion worker never needs source-specific knowledge. Adapters that
 * are not yet implemented are simply absent: the worker records the source as
 * `no_adapter` rather than guessing.
 *
 * The catalogue was trimmed to the sources that can actually deliver tenders
 * (see `source-registry.ts` and `drizzle/0130_tender_source_cleanup.sql`): the
 * 28 national/supranational sources that exposed no usable API and never
 * produced a tender were removed, and their now-unused adapters were deleted
 * alongside them. What remains is the 35 country sources plus the 2
 * supranational feeds (EU TED and World Bank) in `source-registry.ts`. Sources
 * that publish a documented API/OCDS feed are read directly; HTML-only sources
 * use the tolerant HTML-listing scraper and fail closed (the source is flagged
 * unhealthy rather than a tender being fabricated).
 */
export type TenderAdapter = {
  provider: TenderProvider;
  /** Normalise one raw source item, or null when it carries no usable identity. */
  normalise: (raw: unknown) => NormalizedTender | null;
};

export const TENDER_ADAPTERS: Record<string, TenderAdapter> = {
  sam_gov: {
    provider: samGovProvider,
    normalise: (raw) => normaliseSamGovOpportunity(raw as Record<string, unknown>),
  },
  find_a_tender: {
    provider: findATenderProvider,
    normalise: (raw) => normaliseFindATenderRelease(raw as Record<string, unknown>),
  },
  canada_buys: {
    provider: canadaBuysProvider,
    normalise: (raw) => normaliseCanadaBuysRow(raw as Record<string, string>),
  },
  oeffentlichevergabe: {
    provider: oeffentlichevergabeProvider,
    normalise: (raw) => normaliseOeffentlichevergabeRelease(raw as Record<string, unknown>),
  },
  boamp: {
    provider: boampProvider,
    normalise: (raw) => normaliseBoampRecord(raw as Record<string, unknown>),
  },
  tenderned: {
    provider: tendernedProvider,
    normalise: (raw) => normaliseTenderNedPublication(raw as Record<string, unknown>),
  },
  placsp: {
    provider: placspProvider,
    normalise: (raw) => normalisePlacspEntry(raw as Record<string, unknown>),
  },
  ezamowienia: {
    provider: ezamowieniaProvider,
    normalise: (raw) => normaliseEzamowieniaNotice(raw as Record<string, unknown>),
  },
  udbud: {
    provider: udbudProvider,
    normalise: (raw) => normaliseUdbudNotice(raw as Record<string, unknown>),
  },
  simap: {
    provider: simapProvider,
    normalise: (raw) => normaliseSimapProject(raw as Record<string, unknown>),
  },
  austender: {
    provider: austenderProvider,
    normalise: (raw) => normaliseAustenderRelease(raw as Record<string, unknown>),
  },
  ppip: {
    provider: ppipProvider,
    normalise: (raw) => normalisePpipTender(raw as Record<string, unknown>),
  },
  za_etenders: {
    provider: zaEtendersProvider,
    normalise: (raw) => normaliseZaEtendersRelease(raw as Record<string, unknown>),
  },
  ghaneps: {
    provider: ghanepsProvider,
    normalise: (raw) => normaliseGhanepsRow(raw as Record<string, unknown>),
  },
  ted: {
    provider: tedProvider,
    normalise: (raw) => normaliseTedNotice(raw as Record<string, unknown>),
  },
  ted_country: {
    provider: tedCountryProvider,
    normalise: (raw) => normaliseTedNotice(raw as Record<string, unknown>),
  },
  world_bank: {
    provider: worldBankProvider,
    normalise: (raw) => normaliseWorldBankNotice(raw as Record<string, unknown>),
  },
  prozorro: {
    provider: prozorroProvider,
    normalise: (raw) => normaliseProzorroTender(raw as Record<string, unknown>),
  },
  pncp: {
    provider: pncpProvider,
    normalise: (raw) => normalisePncpContratacao(raw as Record<string, unknown>),
  },
  mercado_publico: {
    provider: mercadoPublicoProvider,
    normalise: (raw) => normaliseChileMercadoPublico(raw as Record<string, unknown>),
  },
  secop_ii: {
    provider: secopIiProvider,
    normalise: (raw) => normaliseSecopIiProcess(raw as Record<string, unknown>),
  },
  koneps: {
    provider: konepsProvider,
    normalise: (raw) => normaliseKonepsNotice(raw as Record<string, unknown>),
  },
  goszakup: {
    provider: goszakupProvider,
    normalise: (raw) => normaliseGoszakupRelease(raw as Record<string, unknown>),
  },
  kkj: {
    provider: kkjProvider,
    normalise: (raw) => normaliseKkjRow(raw as Record<string, unknown>),
  },
  philgeps: {
    provider: philgepsProvider,
    normalise: (raw) => normalisePhilgepsRow(raw as Record<string, unknown>),
  },
  muasamcong: {
    provider: muasamcongProvider,
    normalise: (raw) => normaliseMuasamcongRow(raw as Record<string, unknown>),
  },
  eprocure_bd: {
    provider: eprocureBdProvider,
    normalise: (raw) => normaliseEprocureBdRow(raw as Record<string, unknown>),
  },
  pakistan_epms: {
    provider: pakistanEpmsProvider,
    normalise: (raw) => normalisePakistanEpmsRow(raw as Record<string, unknown>),
  },
  undp: {
    provider: undpProvider,
    normalise: (raw) => normaliseUndpNotice(raw as UndpNoticeRow),
  },
  paraguay_dncp: {
    provider: paraguayDncpProvider,
    normalise: (raw) => normaliseParaguayDncpRecord(raw as Record<string, unknown>),
  },
};

/** Resolve the adapter for a registry `adapter` value, or undefined when unimplemented. */
export function resolveTenderAdapter(adapter: string): TenderAdapter | undefined {
  return TENDER_ADAPTERS[adapter.trim()];
}

/** The adapter keys that currently have an implementation (for diagnostics and tests). */
export function listImplementedAdapterKeys(): string[] {
  return Object.keys(TENDER_ADAPTERS);
}
