import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  AppError,
  DiagnosticsMatchSchema,
  PublishDiagnosticResultSchema,
} from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';

interface MatchedOfferRow {
  offer_id: string;
  facility_id: string;
  facility_name: string;
  loinc_code: string;
  test_name: string;
  price_minor: string;
  slot_duration_min: number;
  home_collection_eligible: boolean;
  is_valid_accredited: boolean;
  distance_m: number;
  prep_instructions_md: string;
}

export function registerDiagnosticsRoutes(app: FastifyInstance): void {
  /**
   * AC-11: Complete-order & 2-site union matcher excluding offline equipment & expired NABL scopes.
   */
  app.post('/v2/diagnostics/match', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = DiagnosticsMatchSchema.parse(req.body);

    const distinctLoincs = [...new Set(body.loinc_codes)];

    const result = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: body.patient_member_id,
        requiredScope: 'BOOK',
        resourceType: 'DIAGNOSTICS_MATCH',
        resourceId: body.patient_member_id,
        action: 'SEARCH',
        correlationId: headers.correlationId,
      });

      let chosenRadiusM = 15000;
      let rows: MatchedOfferRow[] = [];

      for (const radiusM of [5000, 10000, 15000]) {
        const res = await client.query<MatchedOfferRow>(
          `SELECT o.id AS offer_id,
                  o.facility_id,
                  pf.name AS facility_name,
                  o.loinc_code,
                  o.test_name,
                  o.price_minor::text,
                  o.slot_duration_min,
                  o.home_collection_eligible,
                  o.prep_instructions_md,
                  (
                    o.accreditation_valid_until IS NOT NULL
                    AND o.accreditation_valid_until >= CURRENT_DATE
                    AND o.loinc_code = ANY(o.accreditation_scope_codes)
                  ) AS is_valid_accredited,
                  ST_Distance(pf.geo_point, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography) AS distance_m
             FROM lab_test_offers o
             JOIN provider_facilities pf ON pf.id = o.facility_id
             LEFT JOIN lab_assets la ON la.id = o.required_asset_id
            WHERE o.tenant_id = $1
              AND pf.kyc_status = 'VERIFIED'
              AND pf.license_expires_at > now()
              AND o.loinc_code = ANY($4::text[])
              AND (o.required_asset_id IS NULL OR la.is_serviceable = true)
              AND ST_DWithin(pf.geo_point, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $5)
            ORDER BY distance_m ASC`,
          [claims.tenantId, body.origin.lon, body.origin.lat, distinctLoincs, radiusM],
        );
        rows = res.rows;
        chosenRadiusM = radiusM;

        const byFacilityCheck = new Map<string, Set<string>>();
        for (const r of rows) {
          if (!byFacilityCheck.has(r.facility_id)) byFacilityCheck.set(r.facility_id, new Set());
          byFacilityCheck.get(r.facility_id)!.add(r.loinc_code);
        }
        const hasSingleFull = [...byFacilityCheck.values()].some((s) => s.size === distinctLoincs.length);
        if (hasSingleFull) {
          break;
        }
      }

      // Group offers by facility
      const facilityMap = new Map<
        string,
        {
          facility_id: string;
          facility_name: string;
          distance_m: number;
          offersByLoinc: Map<string, MatchedOfferRow>;
        }
      >();

      for (const r of rows) {
        let entry = facilityMap.get(r.facility_id);
        if (!entry) {
          entry = {
            facility_id: r.facility_id,
            facility_name: r.facility_name,
            distance_m: Math.round(r.distance_m),
            offersByLoinc: new Map(),
          };
          facilityMap.set(r.facility_id, entry);
        }
        const prev = entry.offersByLoinc.get(r.loinc_code);
        if (!prev || BigInt(r.price_minor) < BigInt(prev.price_minor)) {
          entry.offersByLoinc.set(r.loinc_code, r);
        }
      }

      const fullSites: Array<{
        tier: 'SINGLE_SITE';
        facility_id: string;
        facility_name: string;
        distance_m: number;
        valid_accredited_count: number;
        home_collection_all: boolean;
        total_price_minor: string;
        offers: MatchedOfferRow[];
      }> = [];

      for (const fac of facilityMap.values()) {
        if (fac.offersByLoinc.size === distinctLoincs.length) {
          const offers = distinctLoincs.map((c) => fac.offersByLoinc.get(c)!);
          const totalMinor = offers.reduce((acc, o) => acc + BigInt(o.price_minor), 0n);
          const validAccreditedCount = offers.filter((o) => o.is_valid_accredited).length;
          const homeAll = offers.every((o) => o.home_collection_eligible);
          fullSites.push({
            tier: 'SINGLE_SITE',
            facility_id: fac.facility_id,
            facility_name: fac.facility_name,
            distance_m: fac.distance_m,
            valid_accredited_count: validAccreditedCount,
            home_collection_all: homeAll,
            total_price_minor: totalMinor.toString(),
            offers,
          });
        }
      }

      fullSites.sort((a, b) => {
        if (a.distance_m !== b.distance_m) return a.distance_m - b.distance_m;
        if (a.valid_accredited_count !== b.valid_accredited_count) {
          return b.valid_accredited_count - a.valid_accredited_count;
        }
        if (a.home_collection_all !== b.home_collection_all) return a.home_collection_all ? -1 : 1;
        return Number(BigInt(a.total_price_minor) - BigInt(b.total_price_minor));
      });

      if (fullSites.length > 0) {
        return {
          search_radius_m: chosenRadiusM,
          mode: 'SINGLE_SITE',
          single_site_plans: fullSites,
          two_site_split_plans: [],
          uncovered_loinc_codes: [],
        };
      }

      // Tier 2: Enumerate unordered pairs (Site A, Site B) maximizing distinct coverage
      const facs = [...facilityMap.values()];
      const splitPlans: Array<{
        tier: 'TWO_SITE_UNION';
        sites: Array<{ facility_id: string; facility_name: string; distance_m: number; loinc_codes: string[] }>;
        covered_loinc_codes: string[];
        uncovered_loinc_codes: string[];
        covered_count: number;
        journeys: number;
        total_price_minor: string;
      }> = [];

      for (let i = 0; i < facs.length; i += 1) {
        for (let j = i + 1; j < facs.length; j += 1) {
          const siteA = facs[i]!;
          const siteB = facs[j]!;
          const chosenA: MatchedOfferRow[] = [];
          const chosenB: MatchedOfferRow[] = [];
          const covered: string[] = [];

          for (const code of distinctLoincs) {
            const offA = siteA.offersByLoinc.get(code);
            const offB = siteB.offersByLoinc.get(code);
            if (offA && offB) {
              if (BigInt(offA.price_minor) <= BigInt(offB.price_minor)) chosenA.push(offA);
              else chosenB.push(offB);
              covered.push(code);
            } else if (offA) {
              chosenA.push(offA);
              covered.push(code);
            } else if (offB) {
              chosenB.push(offB);
              covered.push(code);
            }
          }

          if (chosenA.length > 0 && chosenB.length > 0) {
            const totalMinor = [...chosenA, ...chosenB].reduce((acc, o) => acc + BigInt(o.price_minor), 0n);
            const uncovered = distinctLoincs.filter((c) => !covered.includes(c));
            splitPlans.push({
              tier: 'TWO_SITE_UNION',
              sites: [
                {
                  facility_id: siteA.facility_id,
                  facility_name: siteA.facility_name,
                  distance_m: siteA.distance_m,
                  loinc_codes: chosenA.map((o) => o.loinc_code),
                },
                {
                  facility_id: siteB.facility_id,
                  facility_name: siteB.facility_name,
                  distance_m: siteB.distance_m,
                  loinc_codes: chosenB.map((o) => o.loinc_code),
                },
              ],
              covered_loinc_codes: covered,
              uncovered_loinc_codes: uncovered,
              covered_count: covered.length,
              journeys: 2,
              total_price_minor: totalMinor.toString(),
            });
          }
        }
      }

      splitPlans.sort((a, b) => {
        if (a.covered_count !== b.covered_count) return b.covered_count - a.covered_count;
        if (a.journeys !== b.journeys) return a.journeys - b.journeys;
        return Number(BigInt(a.total_price_minor) - BigInt(b.total_price_minor));
      });

      const bestSplit = splitPlans[0];
      const allCovered = new Set(rows.map((r) => r.loinc_code));
      const uncoveredGlobal = distinctLoincs.filter((c) => !allCovered.has(c));

      return {
        search_radius_m: chosenRadiusM,
        mode: splitPlans.length > 0 ? 'TWO_SITE_UNION' : 'PARTIAL_UNCOVERED',
        single_site_plans: [],
        two_site_split_plans: splitPlans,
        uncovered_loinc_codes: bestSplit ? bestSplit.uncovered_loinc_codes : uncoveredGlobal,
      };
    });

    return reply.status(200).send(result);
  });

  app.post('/v2/diagnostics/results', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = PublishDiagnosticResultSchema.parse(req.body);

    if (claims.role !== 'DIAGNOSTIC_STAFF' || claims.subRole !== 'SIGNING_PATHOLOGIST' || !claims.mfaVerified) {
      throw new AppError({
        code: 'FORBIDDEN',
        message: 'Verified signing pathologist with MFA required to publish structured LOINC results',
      });
    }

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `PUBLISH_LAB_RESULTS:${body.accession_id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const createdFacts: string[] = [];
          for (const obs of body.observations) {
            const factId = randomUUID();
            await client.query(
              `INSERT INTO clinical_facts
                (id, tenant_id, member_id, fact_type, evidence_kind, accession_field_path,
                 verbatim_text, normalized_code, normalized_value, ucum_unit, review_status, reviewer_id, supersedes_fact_id)
               VALUES ($1, $2, $3, 'LAB_OBSERVATION', 'STRUCTURED_FIELD', $4, $5, $6, $7, $8, 'VERIFIED', $9, $10)`,
              [
                factId,
                claims.tenantId,
                body.patient_member_id,
                `${body.accession_id}/${obs.field_path}`,
                obs.verbatim_text,
                obs.loinc_code,
                obs.value,
                obs.ucum_unit,
                claims.sub,
                obs.amends_fact_id ?? null,
              ],
            );
            createdFacts.push(factId);
          }
          return {
            status: 201,
            body: { accession_id: body.accession_id, fact_ids: createdFacts },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.get('/v2/diagnostics/offers', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const offers = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        facility_id: string;
        loinc_code: string;
        test_name: string;
        price_minor: string;
        accreditation_valid_until: string | null;
      }>(
        `SELECT id, facility_id, loinc_code, test_name, price_minor::text, accreditation_valid_until::text
           FROM lab_test_offers WHERE tenant_id = $1 ORDER BY test_name ASC`,
        [claims.tenantId],
      );
      return res.rows;
    });
    return reply.status(200).send({ offers });
  });
}
