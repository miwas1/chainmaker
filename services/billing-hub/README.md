# services/billing-hub

The one Worker that holds the Paystack and Stripe keys, receives every provider webhook and
forwards each event, signed, to the product it belongs to (docs/BUILD_SPEC.md, section 13).

Status: placeholder, built in Phase 8. No payment keys or payment SDKs may appear anywhere
else in the repo.
