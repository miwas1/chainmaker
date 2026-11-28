/**
 * @kit/billing: plan state, entitlements, billing events and their signatures, and the hub
 * client contract. Pure code: storage lives in @kit/server's data layer, payment providers
 * only in services/billing-hub. @provisional
 */
export {
  BILLING_EVENT_TYPES,
  type BillingEvent,
  type BillingEventInput,
  BillingEventSchema,
  type BillingEventType,
  type ProviderName,
} from "./events";
export type {
  CheckoutRequest,
  CheckoutResponse,
  ConfirmResult,
  HubClient,
  SubscriptionState,
} from "./hub";
export {
  DEFAULT_TOLERANCE_SECONDS,
  SIGNATURE_HEADER,
  safeEqual,
  signEvent,
  type VerifyResult,
  verifyEvent,
} from "./signing";
export {
  applyEvent,
  banner,
  type Entitlement,
  effectivePlan,
  entitlement,
  type Notice,
  type OrgPlan,
  type PaymentRecord,
  type PlanStatus,
  trialEndingSoon,
  trialPlan,
  type Usage,
} from "./state";
