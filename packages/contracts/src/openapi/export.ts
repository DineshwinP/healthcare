import { zodToJsonSchemaDefinition } from './schema-helper.js';
import * as auth from '../schemas/auth.js';
import * as consent from '../schemas/consent.js';
import * as twin from '../schemas/twin.js';
import * as provider from '../schemas/provider.js';
import * as commerce from '../schemas/commerce.js';
import * as diagnostics from '../schemas/diagnostics.js';
import * as care from '../schemas/care.js';
import * as audit from '../schemas/audit.js';
import * as governance from '../schemas/governance.js';
import * as sos from '../schemas/sos.js';
import { ErrorPayloadSchema } from '../errors.js';
import { KafkaEnvelopeSchema } from '../events.js';

export function buildOpenApiDocument(): Record<string, unknown> {
  const schemas = {
    ErrorPayload: zodToJsonSchemaDefinition(ErrorPayloadSchema),
    KafkaEnvelope: zodToJsonSchemaDefinition(KafkaEnvelopeSchema),
    OtpRequest: zodToJsonSchemaDefinition(auth.OtpRequestSchema),
    OtpVerify: zodToJsonSchemaDefinition(auth.OtpVerifySchema),
    CreateFamilyMember: zodToJsonSchemaDefinition(auth.CreateFamilyMemberSchema),
    CreateConsentGrant: zodToJsonSchemaDefinition(consent.CreateConsentGrantSchema),
    UploadTwinDocument: zodToJsonSchemaDefinition(twin.UploadTwinDocumentSchema),
    CreateSignedErx: zodToJsonSchemaDefinition(provider.CreateSignedErxSchema),
    CreateQuote: zodToJsonSchemaDefinition(commerce.CreateQuoteSchema),
    DiagnosticsMatch: zodToJsonSchemaDefinition(diagnostics.DiagnosticsMatchSchema),
    CreateCareQuote: zodToJsonSchemaDefinition(care.CreateCareQuoteSchema),
    VoiceActionConfirm: zodToJsonSchemaDefinition(audit.VoiceActionConfirmSchema),
    OpenSecurityIncident: zodToJsonSchemaDefinition(governance.OpenSecurityIncidentSchema),
    SosDoctorSearch: zodToJsonSchemaDefinition(sos.SosDoctorSearchSchema),
    CreateSosCase: zodToJsonSchemaDefinition(sos.CreateSosCaseSchema),
    BedHoldRequest: zodToJsonSchemaDefinition(sos.BedHoldRequestSchema),
  };

  return {
    openapi: '3.1.0',
    jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema',
    info: {
      title: 'AarogyaTwin v1 API Contracts',
      version: '1.0.0',
    },
    components: {
      schemas,
    },
  };
}
