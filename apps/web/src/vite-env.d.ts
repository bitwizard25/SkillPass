/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WORKFLOW_URL?: string;
  readonly VITE_VERIFICATION_URL?: string;
  readonly VITE_ISSUANCE_URL?: string;
  readonly VITE_MOCK_PROVIDERS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
