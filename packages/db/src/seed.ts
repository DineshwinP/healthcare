import { createHash } from 'node:crypto';
import { getPool, closePool } from './index.js';
import { PILOT_IDS, DEV_TOTP_SECRET_BASE32 } from './fixtures.js';

const LOCALES = ['en', 'te', 'hi', 'ta', 'mr', 'kn', 'bn', 'gu', 'ml'] as const;

const PROBLEM_DEFS = [
  { code: 'head_trauma', role: 'NEUROSURGEON', tier: 1, caps: ['CT_SCAN', 'TRAUMA_ICU'], alias: 'head injury bleeding concussion' },
  { code: 'chest_pain', role: 'CARDIOLOGIST', tier: 1, caps: ['CATH_LAB', 'CCU'], alias: 'chest pain heart attack angina' },
  { code: 'possible_stroke', role: 'NEUROLOGIST', tier: 1, caps: ['STROKE_UNIT', 'CT_SCAN'], alias: 'stroke paralysis slurred speech' },
  { code: 'burn', role: 'BURN_PLASTIC', tier: 1, caps: ['BURN_ICU'], alias: 'severe fire burn scald' },
  { code: 'pediatric_seizure', role: 'PEDIATRIC_ER', tier: 1, caps: ['PICU'], alias: 'child seizure fits fever' },
  { code: 'obstetric_emergency', role: 'OBGYN_ER', tier: 1, caps: ['NICU', 'OT_24X7'], alias: 'pregnancy bleeding labor emergency' },
] as const;

const NFI_SALTS = [
  { code: 'NFI-MET-500', name: 'Metformin Hydrochloride 500mg', cls: 'ANTIDIABETIC', price: 1800, sched: 'H' },
  { code: 'NFI-ATRV-10', name: 'Atorvastatin 10mg', cls: 'STATIN', price: 2200, sched: 'H' },
  { code: 'NFI-AMLO-5', name: 'Amlodipine 5mg', cls: 'ANTIHYPERTENSIVE', price: 1200, sched: 'H' },
  { code: 'NFI-AMOX-500', name: 'Amoxicillin 500mg', cls: 'ANTIBIOTIC', price: 4500, sched: 'H1' },
  { code: 'NFI-PARA-650', name: 'Paracetamol 650mg', cls: 'ANALGESIC', price: 1500, sched: 'OTC' },
  { code: 'NFI-INSU-GLAR', name: 'Insulin Glargine 100IU/mL', cls: 'INSULIN', price: 42000, sched: 'H' },
  { code: 'NFI-CEFTR-1G', name: 'Ceftriaxone 1g IV', cls: 'INJECTABLE_ANTIBIOTIC', price: 5600, sched: 'H1' },
] as const;

export async function runSeed(): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.bypass_rls', 'true', true)");

    // 1. Facilities (Hyderabad Pilot Corridor)
    const facilities = [
      {
        id: PILOT_IDS.FAC_HOSPITAL_1,
        type: 'HOSPITAL',
        name: 'Aarogya Apex Trauma & Heart Institute',
        kyc: 'VERIFIED',
        lic: 'HFR-IN-TS-001',
        lon: 78.4867,
        lat: 17.385,
        flags: { CT_SCAN: true, TRAUMA_ICU: true, CATH_LAB: true, CCU: true, STROKE_UNIT: true, PICU: true, NICU: true, OT_24X7: true },
      },
      {
        id: PILOT_IDS.FAC_HOSPITAL_2,
        type: 'HOSPITAL',
        name: 'Deccan Metro Care Hospital',
        kyc: 'VERIFIED',
        lic: 'HFR-IN-TS-002',
        lon: 78.4512,
        lat: 17.4239,
        flags: { CT_SCAN: true, TRAUMA_ICU: true, BURN_ICU: true, NICU: true, OT_24X7: true },
      },
      {
        id: PILOT_IDS.FAC_PHARMACY_1,
        type: 'PHARMACY',
        name: 'Banjara 24x7 MedPlus Pilot Pharmacy',
        kyc: 'VERIFIED',
        lic: 'DL-TS-HYD-2026-991',
        lon: 78.4483,
        lat: 17.4156,
        flags: { cold_chain: true, icu_24x7: true },
      },
      {
        id: PILOT_IDS.FAC_LAB_1,
        type: 'LAB',
        name: 'Nizamabad-Hyd NABL Reference Diagnostics',
        kyc: 'VERIFIED',
        lic: 'NABL-MC-4421',
        lon: 78.4744,
        lat: 17.4062,
        flags: { nabl: true, home_collection: true },
      },
      {
        id: PILOT_IDS.FAC_LAB_2,
        type: 'LAB',
        name: 'Jubilee Molecular & PET-CT Centre',
        kyc: 'VERIFIED',
        lic: 'NABL-MC-8812',
        lon: 78.4071,
        lat: 17.4319,
        flags: { nabl: true, pet_ct: true },
      },
      {
        id: PILOT_IDS.FAC_CARE_1,
        type: 'CARE_CENTER',
        name: 'Sahaya Home Nursing & Eldercare',
        kyc: 'VERIFIED',
        lic: 'CARE-TS-301',
        lon: 78.46,
        lat: 17.4,
        flags: { home_rn: true },
      },
      {
        id: PILOT_IDS.FAC_BLOOD_1,
        type: 'BLOOD_BANK',
        name: 'RedCross Pilot Component Blood Centre',
        kyc: 'VERIFIED',
        lic: 'BB-TS-108',
        lon: 78.491,
        lat: 17.392,
        flags: { sdp_apheresis: true },
      },
    ];

    for (const f of facilities) {
      await client.query(
        `INSERT INTO provider_facilities
          (id, tenant_id, facility_type, name, kyc_status, license_number, license_expires_at, geo_point, readiness_flags)
         VALUES ($1, $2, $3, $4, $5, $6, now() + INTERVAL '365 days', ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography, $9::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [f.id, PILOT_IDS.TENANT_ID, f.type, f.name, f.kyc, f.lic, f.lon, f.lat, JSON.stringify(f.flags)],
      );
    }

    // 2. Users across all 10 roles
    const mfaEnc = Buffer.from(DEV_TOTP_SECRET_BASE32, 'utf8');
    const users = [
      { id: PILOT_IDS.USER_PATIENT, phone: '+919848000001', role: 'PATIENT', sub: 'NONE', org: null, mfa: false, cred: null },
      { id: PILOT_IDS.USER_CAREGIVER, phone: '+919848000002', role: 'FAMILY_CAREGIVER', sub: 'NONE', org: null, mfa: false, cred: null },
      { id: PILOT_IDS.USER_CLINICIAN_1, phone: '+919848000003', role: 'CLINICIAN', sub: 'NONE', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: true, cred: 'NMC-TS-10001' },
      { id: PILOT_IDS.USER_CLINICIAN_2, phone: '+919848000004', role: 'CLINICIAN', sub: 'NONE', org: PILOT_IDS.FAC_HOSPITAL_2, mfa: true, cred: 'NMC-TS-10002' },
      { id: PILOT_IDS.USER_HOSP_BED, phone: '+919848000005', role: 'HOSPITAL_STAFF', sub: 'BED_MANAGER', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: true, cred: 'HOSP-STAFF-1' },
      { id: PILOT_IDS.USER_HOSP_FLEET, phone: '+919848000006', role: 'HOSPITAL_STAFF', sub: 'FLEET_PLANNER', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: true, cred: 'HOSP-STAFF-2' },
      { id: PILOT_IDS.USER_HOSP_BLOOD, phone: '+919848000007', role: 'HOSPITAL_STAFF', sub: 'BLOOD_OFFICER', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: true, cred: 'HOSP-STAFF-3' },
      { id: PILOT_IDS.USER_HOSP_BILL, phone: '+919848000008', role: 'HOSPITAL_STAFF', sub: 'BILL_REVIEWER', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: true, cred: 'HOSP-STAFF-4' },
      { id: PILOT_IDS.USER_PHARMACIST, phone: '+919848000009', role: 'PHARMACIST', sub: 'NONE', org: PILOT_IDS.FAC_PHARMACY_1, mfa: true, cred: 'PCI-TS-7712' },
      { id: PILOT_IDS.USER_LAB_MANAGER, phone: '+919848000010', role: 'DIAGNOSTIC_STAFF', sub: 'LAB_MANAGER', org: PILOT_IDS.FAC_LAB_1, mfa: true, cred: 'LAB-MGR-1' },
      { id: PILOT_IDS.USER_PATHOLOGIST, phone: '+919848000011', role: 'DIAGNOSTIC_STAFF', sub: 'SIGNING_PATHOLOGIST', org: PILOT_IDS.FAC_LAB_1, mfa: true, cred: 'NMC-PATH-55' },
      { id: PILOT_IDS.USER_PAYER, phone: '+919848000012', role: 'PAYER_TPA_REVIEWER', sub: 'NONE', org: null, mfa: true, cred: 'TPA-REV-1' },
      { id: PILOT_IDS.USER_FIELD_DRIVER, phone: '+919848000013', role: 'FIELD_PARTNER', sub: 'DRIVER', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: false, cred: 'DL-TS-DRV-1' },
      { id: PILOT_IDS.USER_FIELD_PARAMEDIC_1, phone: '+919848000014', role: 'FIELD_PARTNER', sub: 'PARAMEDIC', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: false, cred: 'EMT-TS-1' },
      { id: PILOT_IDS.USER_FIELD_PARAMEDIC_2, phone: '+919848000015', role: 'FIELD_PARTNER', sub: 'PARAMEDIC', org: PILOT_IDS.FAC_HOSPITAL_1, mfa: false, cred: 'EMT-TS-2' },
      { id: PILOT_IDS.USER_FIELD_RN, phone: '+919848000016', role: 'FIELD_PARTNER', sub: 'RN', org: PILOT_IDS.FAC_CARE_1, mfa: false, cred: 'INC-RN-9921' },
      { id: PILOT_IDS.USER_FIELD_ATTENDANT, phone: '+919848000017', role: 'FIELD_PARTNER', sub: 'ATTENDANT', org: PILOT_IDS.FAC_CARE_1, mfa: false, cred: 'CARE-ATT-41' },
      { id: PILOT_IDS.USER_GOV_OP_1, phone: '+919848000018', role: 'GOVERNANCE_OPS', sub: 'NONE', org: null, mfa: true, cred: 'GOV-OPS-1' },
      { id: PILOT_IDS.USER_GOV_OP_2, phone: '+919848000019', role: 'GOVERNANCE_OPS', sub: 'NONE', org: null, mfa: true, cred: 'GOV-OPS-2' },
    ];

    for (const u of users) {
      await client.query(
        `INSERT INTO users
          (id, tenant_id, phone_e164, role, sub_role, org_id, mfa_secret_enc, mfa_enabled, credential_ref, credential_verified_until, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + INTERVAL '365 days', 'ACTIVE')
         ON CONFLICT (id) DO NOTHING`,
        [u.id, PILOT_IDS.TENANT_ID, u.phone, u.role, u.sub, u.org, u.mfa ? mfaEnc : null, u.mfa, u.cred],
      );
    }

    // 3. Family & Members (Self + Mother)
    await client.query(
      `INSERT INTO families (id, tenant_id, primary_user_id, max_dependents)
       VALUES ($1, $2, $3, 6) ON CONFLICT (id) DO NOTHING`,
      [PILOT_IDS.FAMILY_1, PILOT_IDS.TENANT_ID, PILOT_IDS.USER_PATIENT],
    );

    await client.query(
      `INSERT INTO family_members (id, tenant_id, family_id, user_id, full_name, dob, dob_precision, relationship, is_minor)
       VALUES ($1, $2, $3, $4, 'Ramesh Rao', '1985-04-12', 'EXACT', 'SELF', false)
       ON CONFLICT (id) DO NOTHING`,
      [PILOT_IDS.MEMBER_SELF, PILOT_IDS.TENANT_ID, PILOT_IDS.FAMILY_1, PILOT_IDS.USER_PATIENT],
    );

    await client.query(
      `INSERT INTO family_members (id, tenant_id, family_id, user_id, full_name, dob, dob_precision, relationship, is_minor)
       VALUES ($1, $2, $3, NULL, 'Lakshmi Devi', '1958-09-01', 'EXACT', 'MOTHER', false)
       ON CONFLICT (id) DO NOTHING`,
      [PILOT_IDS.MEMBER_MOTHER, PILOT_IDS.TENANT_ID, PILOT_IDS.FAMILY_1],
    );

    // 4. NFI-2026 Salts
    for (const salt of NFI_SALTS) {
      await client.query(
        `INSERT INTO nfi_salts_catalog (salt_code, generic_name, therapeutic_class, jan_aushadhi_price_minor, schedule_class, is_active)
         VALUES ($1, $2, $3, $4, $5, true) ON CONFLICT (salt_code) DO NOTHING`,
        [salt.code, salt.name, salt.cls, salt.price, salt.sched],
      );
    }

    // 5. 9-Locale Clinician-Signed Emergency Problem Taxonomy
    for (const locale of LOCALES) {
      for (const def of PROBLEM_DEFS) {
        const ruleHash = createHash('sha256').update(`${locale}:${def.code}:${def.role}`).digest('hex');
        const ruleId = `${ruleHash.slice(0, 8)}-${ruleHash.slice(8, 12)}-4${ruleHash.slice(13, 16)}-8${ruleHash.slice(17, 20)}-${ruleHash.slice(20, 32)}`;
        await client.query(
          `INSERT INTO problem_specialty_taxonomy
            (version, locale, problem_code, role_code, rule_id, normalized_alias, match_tier, required_capabilities, effective_range, clinical_approver_id, signature_ref)
           VALUES ('v1.0', $1, $2, $3, $4, $5, $6, $7, tstzrange(now() - INTERVAL '1 day', now() + INTERVAL '365 days', '[)'), $8, 'ML-DSA-65:TAXONOMY-SEED-V1')
           ON CONFLICT DO NOTHING`,
          [locale, def.code, def.role, ruleId, def.alias, def.tier, def.caps, PILOT_IDS.USER_CLINICIAN_1],
        );
      }
    }

    // 6. Pharmacy Inventory Items (Sole-Writer Seed)
    await client.query(
      `INSERT INTO pharmacy_inventory_items
        (id, tenant_id, facility_id, sku, batch_no, manufacturer, brand_name, nfi_salt_code, strength, form,
         units_per_pack, loose_sale_allowed, expiry_date, schedule_class, on_hand, reserved, mrp_minor, sale_price_minor,
         hsn_code, gst_rule_version, delivery_radius_m, is_24x7_icu)
       VALUES
        ($1, $2, $3, 'SKU-GLYC-500', 'BATCH-2026-A1', 'USV Pharma', 'Glycomet 500 SR', 'NFI-MET-500', '500mg', 'TABLET',
         10, true, CURRENT_DATE + INTERVAL '365 days', 'H', 100, 0, 4500, 3800, '30049099', 'GST_2026_V1', 15000, true),
        ($4, $2, $3, 'SKU-ATRV-10', 'BATCH-2026-B2', 'Pfizer', 'Lipitor 10', 'NFI-ATRV-10', '10mg', 'TABLET',
         15, false, CURRENT_DATE + INTERVAL '300 days', 'H', 60, 0, 9500, 8200, '30049099', 'GST_2026_V1', 15000, true),
        ($5, $2, $3, 'SKU-EXP-99', 'BATCH-EXP-01', 'DemoLabs', 'ExpiredMed 500', 'NFI-PARA-650', '650mg', 'TABLET',
         10, false, CURRENT_DATE - INTERVAL '10 days', 'OTC', 50, 0, 2000, 1500, '30049099', 'GST_2026_V1', 15000, false)
       ON CONFLICT (id) DO NOTHING`,
      [
        PILOT_IDS.PHARM_ITEM_METFORMIN,
        PILOT_IDS.TENANT_ID,
        PILOT_IDS.FAC_PHARMACY_1,
        PILOT_IDS.PHARM_ITEM_ATORVA,
        PILOT_IDS.PHARM_ITEM_EXPIRED,
      ],
    );

    // 7. Hospital Beds & Fleet & Clinician Emergency Roster
    await client.query(
      `INSERT INTO hospital_beds (id, tenant_id, facility_id, physical_code, bed_class, has_ventilator, is_staffed, operational_status)
       VALUES
        ($1, $2, $3, 'MICU-01', 'MICU', true, true, 'AVAILABLE'),
        ($4, $2, $3, 'MICU-02', 'MICU', true, true, 'AVAILABLE'),
        ($5, $2, $6, 'WARD-01', 'WARD', false, true, 'AVAILABLE')
       ON CONFLICT (id) DO NOTHING`,
      [PILOT_IDS.BED_ICU_1, PILOT_IDS.TENANT_ID, PILOT_IDS.FAC_HOSPITAL_1, PILOT_IDS.BED_ICU_2, PILOT_IDS.BED_WARD_1, PILOT_IDS.FAC_HOSPITAL_2],
    );

    await client.query(
      `INSERT INTO hospital_fleet_vehicles (id, tenant_id, hospital_id, call_sign, source_pool, fleet_class, equipment)
       VALUES
        ($1, $2, $3, 'AMB-HYD-BLS-01', 'OWNED', 'BLS', ARRAY['OXYGEN','STRETCHER']),
        ($4, $2, $3, 'AMB-HYD-ALS-01', 'OWNED', 'ALS', ARRAY['OXYGEN','DEFIB','VENTILATOR']),
        ($5, $2, $3, 'AMB-PRT-ICU-01', 'CONTRACTED', 'ICU', ARRAY['OXYGEN','DEFIB','VENTILATOR','SYRINGE_PUMP']),
        ($6, $2, $3, 'MORT-VAN-01', 'OWNED', 'MORTUARY', ARRAY[]::TEXT[])
       ON CONFLICT (id) DO NOTHING`,
      [
        PILOT_IDS.VEHICLE_BLS_1,
        PILOT_IDS.TENANT_ID,
        PILOT_IDS.FAC_HOSPITAL_1,
        PILOT_IDS.VEHICLE_ALS_1,
        PILOT_IDS.VEHICLE_ICU_PARTNER,
        PILOT_IDS.VEHICLE_MORTUARY,
      ],
    );

    await client.query(
      `INSERT INTO hospital_fleet_crews (id, tenant_id, hospital_id, driver_user_id, paramedic_user_id, source_pool, is_on_duty)
       VALUES
        ($1, $2, $3, $4, $5, 'OWNED', true),
        ($6, $2, $3, $4, $7, 'OWNED', true),
        ($8, $2, $3, $4, $7, 'CONTRACTED', true)
       ON CONFLICT (id) DO NOTHING`,
      [
        PILOT_IDS.CREW_OWNED_1,
        PILOT_IDS.TENANT_ID,
        PILOT_IDS.FAC_HOSPITAL_1,
        PILOT_IDS.USER_FIELD_DRIVER,
        PILOT_IDS.USER_FIELD_PARAMEDIC_1,
        PILOT_IDS.CREW_OWNED_2,
        PILOT_IDS.USER_FIELD_PARAMEDIC_2,
        PILOT_IDS.CREW_PARTNER_1,
      ],
    );

    await client.query(
      `INSERT INTO clinician_emergency_roster
        (id, tenant_id, practitioner_role_id, practitioner_user_id, hospital_id, site_id, credential_check_id, verified_until,
         specialty_code, shift_range, state, heartbeat_at, available_slots)
       VALUES
        ($1, $2, $3, $4, $5, $5, gen_random_uuid(), now() + INTERVAL '180 days',
         'CARDIOLOGIST', tstzrange(now() - INTERVAL '2 hours', now() + INTERVAL '10 hours', '[)'), 'ON_DUTY_AVAILABLE', now(), 1),
        ($6, $2, $7, $8, $9, $9, gen_random_uuid(), now() + INTERVAL '180 days',
         'NEUROSURGEON', tstzrange(now() - INTERVAL '2 hours', now() + INTERVAL '10 hours', '[)'), 'ON_DUTY_AVAILABLE', now(), 1)
       ON CONFLICT (id) DO NOTHING`,
      [
        PILOT_IDS.ROSTER_1,
        PILOT_IDS.TENANT_ID,
        PILOT_IDS.PRACT_ROLE_1,
        PILOT_IDS.USER_CLINICIAN_1,
        PILOT_IDS.FAC_HOSPITAL_1,
        PILOT_IDS.ROSTER_2,
        PILOT_IDS.PRACT_ROLE_2,
        PILOT_IDS.USER_CLINICIAN_2,
        PILOT_IDS.FAC_HOSPITAL_2,
      ],
    );

    // 8. Lab Assets & Test Offers (for AC-11 complete / 2-site matcher)
    await client.query(
      `INSERT INTO lab_assets (id, tenant_id, facility_id, asset_class, is_serviceable)
       VALUES
        ($1, $2, $3, 'MRI_3T', true),
        ($4, $2, $5, 'PET_CT', false),
        ($6, $2, $5, 'STANDARD_LAB', true)
       ON CONFLICT (id) DO NOTHING`,
      [
        PILOT_IDS.LAB_ASSET_MRI,
        PILOT_IDS.TENANT_ID,
        PILOT_IDS.FAC_LAB_2,
        PILOT_IDS.LAB_ASSET_OFFLINE,
        PILOT_IDS.FAC_LAB_1,
        PILOT_IDS.LAB_ASSET_STD,
      ],
    );

    await client.query(
      `INSERT INTO lab_test_offers
        (id, tenant_id, facility_id, loinc_code, test_name, specimen_type, protocol, required_asset_id,
         accreditation_issuer, accreditation_scope_codes, accreditation_valid_until, home_collection_eligible,
         prep_instructions_md, slot_duration_min, price_minor)
       VALUES
        ('65000000-0000-4000-8000-000000000001', $1, $2, '4548-4', 'HbA1c', 'WHOLE_BLOOD', 'HPLC', $3,
         'NABL', ARRAY['4548-4','2345-7'], CURRENT_DATE + INTERVAL '180 days', true, 'No fasting required.', 15, 45000),
        ('65000000-0000-4000-8000-000000000002', $1, $2, '2345-7', 'Fasting Glucose', 'PLASMA', 'HEXOKINASE', $3,
         'NABL', ARRAY['4548-4','2345-7'], CURRENT_DATE + INTERVAL '180 days', true, '8-10 hour overnight fasting.', 15, 18000),
        ('65000000-0000-4000-8000-000000000003', $1, $2, '44139-4', 'PET-CT Whole Body (Offline)', 'IMAGING', 'FDG_PET', $4,
         'NABL', ARRAY['44139-4'], CURRENT_DATE - INTERVAL '5 days', false, 'Scanner offline.', 60, 1250000),
        ('65000000-0000-4000-8000-000000000004', $1, $5, '24590-2', 'MRI Brain 3T', 'IMAGING', '3T_NEURO', $6,
         'NABL', ARRAY['24590-2'], CURRENT_DATE + INTERVAL '180 days', false, 'Remove all metallic objects.', 45, 650000)
       ON CONFLICT (id) DO NOTHING`,
      [
        PILOT_IDS.TENANT_ID,
        PILOT_IDS.FAC_LAB_1,
        PILOT_IDS.LAB_ASSET_STD,
        PILOT_IDS.LAB_ASSET_OFFLINE,
        PILOT_IDS.FAC_LAB_2,
        PILOT_IDS.LAB_ASSET_MRI,
      ],
    );

    await client.query('COMMIT');
    process.stdout.write('Deterministic India pilot seed completed.\n');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await closePool();
  }
}

runSeed().catch((err) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
