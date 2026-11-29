-- Tender Bid — remove the tender sources that never delivered a tender.
--
-- The admin "Tender Sources" health view listed every configured source and
-- flagged the ones it could not read (a red row). 28 of them were verified never
-- to produce a usable tender: their national portals expose no usable API/feed,
-- are JavaScript-only, or bot-block every request, so each sync failed closed and
-- the row stayed red with zero tenders. Keeping them only added noise and false
-- failures to the admin portal, so they are removed here.
--
-- `server/modules/tender/source-registry.ts` no longer lists these sources and
-- their adapters have been deleted, so this migration only needs to remove the
-- rows the earlier seeds created. Each removed source's tenders are deleted
-- first so no tender is left pointing at a missing source.
--
-- Forward-only and idempotent: it only ever deletes these keys, so replaying it
-- is a no-op and any source added later is untouched. The 37 sources that remain
-- in the registry keep their rows, enable/disable choice, config, and sync
-- health.
DELETE `tenders` FROM `tenders`
  JOIN `tender_sources` ON `tenders`.`sourceId` = `tender_sources`.`id`
  WHERE `tender_sources`.`key` IN (
    'be_enotification', 'it_anac', 'fi_hilma', 'ie_etenders', 'no_doffin',
    'in_cppp', 'ng_nocopo', 'ae_etimad', 'sa_etimad', 'cn_ccgp', 'id_spse',
    'eg_etenders', 'et_egp', 'ge_procurement', 'lk_treasury', 'ma_marchespublics',
    'md_mtender', 'mx_comprasmx', 'np_bolpatra', 'pe_oece', 'rs_portal',
    'tn_tuneps', 'tr_ekap', 'tz_nest', 'ug_gpp', 'ungm', 'afdb', 'adb'
  );

DELETE FROM `tender_sources`
  WHERE `key` IN (
    'be_enotification', 'it_anac', 'fi_hilma', 'ie_etenders', 'no_doffin',
    'in_cppp', 'ng_nocopo', 'ae_etimad', 'sa_etimad', 'cn_ccgp', 'id_spse',
    'eg_etenders', 'et_egp', 'ge_procurement', 'lk_treasury', 'ma_marchespublics',
    'md_mtender', 'mx_comprasmx', 'np_bolpatra', 'pe_oece', 'rs_portal',
    'tn_tuneps', 'tr_ekap', 'tz_nest', 'ug_gpp', 'ungm', 'afdb', 'adb'
  );
