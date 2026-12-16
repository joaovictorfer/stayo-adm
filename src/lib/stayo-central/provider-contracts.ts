// Reference: STAYO App c5e2b1e0, docs/api/openapi-consolidated-v1.json.
// Generated projection of explicitly read schemas; unknown fields are stripped, never forwarded.
import { z } from "zod";
import { metaSchema } from "./contracts";
export const adminPropertySchema = z.object({
  id: z.string().nullable(),
  code: z.string().nullable(),
  property_code: z.string().nullable(),
  name: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  neighborhood: z.string().nullable(),
  status: z.string().nullable(),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
  max_guests: z.number().finite().nullable(),
  bedrooms: z.number().finite().nullable(),
  bathrooms: z.number().finite().nullable(),
  parking_spaces: z.number().finite().nullable(),
  address: z.object({
    street: z.string().nullable(),
    number: z.string().nullable(),
    complement: z.string().nullable(),
    zip_code: z.string().nullable(),
  }),
  external_listing_ids: z.array(z.string()),
  owners: z.array(
    z.object({
      owner_id: z.string().nullable(),
      owner_name: z.string().nullable(),
      role: z.string().nullable(),
      status: z.string().nullable(),
      ownership_percent: z.number().finite().nullable(),
      is_primary_contact: z.boolean().nullable(),
    }),
  ),
});
export const adminOwnerSchema = z.object({
  id: z.string().nullable(),
  full_name: z.string().nullable(),
  legal_name: z.string().nullable(),
  trade_name: z.string().nullable(),
  person_type: z.string().nullable(),
  document_type: z.string().nullable(),
  document_masked: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  whatsapp: z.string().nullable(),
  registration_status: z.string().nullable(),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
  is_active: z.boolean().nullable(),
  default_stayo_percent: z.number().finite().nullable(),
  properties: z.array(
    z.object({
      property_id: z.string().nullable(),
      property_name: z.string().nullable(),
      role: z.string().nullable(),
      status: z.string().nullable(),
      payout_method: z.string().nullable(),
      start_date: z.string().nullable(),
      end_date: z.string().nullable(),
      ownership_percent: z.number().finite().nullable(),
      payout_percent: z.number().finite().nullable(),
      receives_payout: z.boolean().nullable(),
    }),
  ),
  contracts: z.array(
    z.object({
      id: z.string().nullable(),
      property_id: z.string().nullable(),
      title: z.string().nullable(),
      status: z.string().nullable(),
      start_date: z.string().nullable(),
      end_date: z.string().nullable(),
    }),
  ),
});
export const adminReservationSchema = z.object({
  id: z.string().nullable(),
  reservation_code: z.string().nullable(),
  channel: z.string().nullable(),
  source_channel: z.string().nullable(),
  external_reservation_id: z.string().nullable(),
  external_reservation_code: z.string().nullable(),
  property_id: z.string().nullable(),
  checkin_date: z.string().nullable(),
  checkout_date: z.string().nullable(),
  guest_name: z.string().nullable(),
  status: z.string().nullable(),
  web_checkin_status: z.string().nullable(),
  block_reason: z.string().nullable(),
  block_purpose: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  cancel_reason_code: z.string().nullable(),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
  nights: z.number().finite().nullable(),
  adults: z.number().finite().nullable(),
  children: z.number().finite().nullable(),
  infants: z.number().finite().nullable(),
  is_block: z.boolean(),
});
export const adminCheckinTitularSchema = z.object({
  titular_status: z.union([z.literal("resolved"), z.literal("missing"), z.literal("ambiguous")]),
  guest_id: z.string().nullable(),
  document_status: z.union([
    z.literal("missing"),
    z.literal("valid_cpf"),
    z.literal("non_cpf_document"),
    z.literal("invalid_cpf"),
    z.null(),
  ]),
  document: z.string().nullable(),
  document_visibility: z.union([
    z.literal("restricted"),
    z.literal("sensitive_scope"),
    z.literal("omitted_unresolved_titular"),
  ]),
});
export const adminCheckinSchema = z.object({
  reservation_id: z.string().nullable(),
  web_checkin_status: z.string().nullable(),
  submitted_at: z.string().nullable(),
  reviewed_at: z.string().nullable(),
  occupancy_confirmation_status: z.string().nullable(),
  guests_registered: z.number().int().safe(),
  guests_pending: z.number().int().safe(),
  guests: z.array(
    z.object({
      id: z.string().nullable(),
      name: z.string().nullable(),
      document_type: z.string().nullable(),
      selfie_status: z.string().nullable(),
      review_status: z.string().nullable(),
      invite_status: z.string().nullable(),
      sort_index: z.number().finite().nullable(),
      is_primary: z.boolean(),
    }),
  ),
  titular: adminCheckinTitularSchema,
});
export const adminStatementMoneySchema = z.object({
  cents: z.number().int().safe().nullable(),
  currency: z.literal("BRL"),
  origin: z.union([
    z.literal("real"),
    z.literal("manual"),
    z.literal("estimated"),
    z.literal("missing"),
    z.literal("indeterminate"),
  ]),
  source: z.string().optional(),
  reliability: z.union([
    z.literal("confirmed"),
    z.literal("pending_reconciliation"),
    z.literal("unavailable"),
  ]),
});
export const providerEnvelope = <T extends z.ZodTypeAny>(data: T) =>
  z.object({ data, meta: metaSchema });
export type CentralReservation = z.infer<typeof adminReservationSchema>;
export type CentralCheckin = z.infer<typeof adminCheckinSchema>;
export type StatementMoney = z.infer<typeof adminStatementMoneySchema>;
