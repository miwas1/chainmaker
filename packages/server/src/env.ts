/**
 * Bindings and variables every product Worker can rely on.
 * Later phases add DB, FILES, RUN_WORKFLOW, EMAIL and the model and billing settings
 * (docs/BUILD_SPEC.md, Appendix B).
 *
 * @provisional
 */
export interface KitEnv {
  /** Static assets binding for the web UI. Absent in some unit tests. */
  ASSETS?: Fetcher;
  /** Public base URL of the product, on its own domain. */
  APP_URL?: string;
}
