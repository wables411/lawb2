/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional dedicated Solana mainnet RPC (Helius, Alchemy, etc.) — avoids public-RPC 403 in the browser. */
  readonly VITE_SOLANA_RPC_URL?: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_DATABASE_URL?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  /** RemiliaNET login client id (public — see src/config/remiliaNet.ts). Empty hides the link UI. */
  readonly VITE_REMILIA_CLIENT_ID?: string;
  /** Extra RemiliaNET scopes beyond `openid`, space-separated. */
  readonly VITE_REMILIA_EXTRA_SCOPES?: string;
  /** When on, leaderboard points require a verified RemiliaNET link. */
  readonly VITE_REMILIA_LEADERBOARD_GATE?: string;
}

interface Window {
  ethereum?: any;
  solana?: {
    isPhantom?: boolean;
    connect: () => Promise<{ publicKey: { toString: () => string } }>;
    publicKey?: { toString: () => string };
  };
}
