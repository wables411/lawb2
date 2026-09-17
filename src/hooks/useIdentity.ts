/**
 * Live identity state for the three-dot strip, plus the one action per step.
 * Mounted several times at once (taskbar, profile, market gate, chat), so every
 * network read here is memoized at module level and shared.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSignMessage } from 'wagmi';
import { REMILIA_LOGIN_ENABLED } from '../config/remiliaNet';
import { claimWalletConnectLeaderboardBonus, normalizeLeaderboardPathKey } from '../firebaseLeaderboard';
import { firebaseProfiles } from '../firebaseProfiles';
import { getWalletAuthStatus, primeWalletAuthStatus, subscribeWalletAuth, type WalletAuthStatus } from '../firebaseWalletAuth';
import { deriveIdentity, describeLinkError, shortWallet, type IdentityAction, type IdentityErrorView, type IdentityModel } from '../identity';
import { completeRemiliaRedirect, linkRemiliaAccount, RemiliaLinkError } from '../remiliaAuth';
import { getRemiliaLink, invalidateRemiliaLink, type RemiliaLink } from '../remiliaLink';
import { signInConnectedWallet } from '../walletSignIn';
import { useAppKitSafe } from './useAppKitSafe';
import { useConnectionDisplay } from './useConnectionDisplay';

/** Fired after a link/unlink/sign-in so every strip and the profile refresh together. */
export const IDENTITY_CHANGED_EVENT = 'lawb:identity-changed';
/** Ask the shell (App/Mobile) to open the Lawb Profile popup. */
export const OPEN_PROFILE_EVENT = 'lawb:open-profile';

export function emitIdentityChanged(detail?: unknown): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(IDENTITY_CHANGED_EVENT, { detail }));
}

// primary-wallet lookups, shared across mounts (60s)
const primaryCache = new Map<string, { at: number; promise: Promise<string> }>();
function getPrimaryCached(key: string): Promise<string> {
  const hit = primaryCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.promise;
  const promise = firebaseProfiles
    .getPrimaryWallet(key)
    .then((p) => normalizeLeaderboardPathKey(p) ?? key)
    .catch(() => key);
  primaryCache.set(key, { at: Date.now(), promise });
  return promise;
}
export function invalidatePrimaryWalletCache(): void {
  primaryCache.clear();
}

// redirect-mode completion runs once per page load, whichever strip mounts first
let redirectRun: Promise<{ link: RemiliaLink | null; error: RemiliaLinkError | null }> | null = null;
function runRedirectCompletion() {
  redirectRun ??= completeRemiliaRedirect()
    .then((link) => ({ link, error: null }))
    .catch((e) => ({ link: null, error: e instanceof RemiliaLinkError ? e : new RemiliaLinkError('link_failed', String(e)) }));
  return redirectRun;
}

export interface Identity extends IdentityModel {
  walletKey: string | null;
  primaryKey: string | null;
  isPrimary: boolean;
  authStatus: WalletAuthStatus;
  link: RemiliaLink | null;
  busy: boolean;
  error: IdentityErrorView | null;
  remiliaEnabled: boolean;
  /** Run a step's action (or an error's fix). */
  act: (action: IdentityAction) => void;
  dismissError: () => void;
}

export function useIdentity(): Identity {
  const conn = useConnectionDisplay();
  const { signMessageAsync } = useSignMessage();
  const { open } = useAppKitSafe();

  const connectedAddress = conn.evmConnected ? conn.evmAddress : conn.solanaConnected ? conn.solanaAddress : undefined;
  const walletKey = useMemo(() => (connectedAddress ? normalizeLeaderboardPathKey(connectedAddress) : null), [connectedAddress]);

  const [authStatus, setAuthStatus] = useState<WalletAuthStatus>(() => getWalletAuthStatus(walletKey));
  const [primaryKey, setPrimaryKey] = useState<string | null>(null);
  const [link, setLink] = useState<RemiliaLink | null | 'unknown'>('unknown');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IdentityErrorView | null>(null);
  const lastActionRef = useRef<IdentityAction>('none');

  // wallet auth status — subscribe + prime (finds persisted sessions)
  useEffect(() => {
    setAuthStatus(getWalletAuthStatus(walletKey));
    if (!walletKey) return;
    const unsub = subscribeWalletAuth(() => setAuthStatus(getWalletAuthStatus(walletKey)));
    void primeWalletAuthStatus(walletKey).then(() => setAuthStatus(getWalletAuthStatus(walletKey)));
    return unsub;
  }, [walletKey]);

  // primary wallet for the connected one
  useEffect(() => {
    let cancelled = false;
    setPrimaryKey(null);
    if (!walletKey) return;
    void getPrimaryCached(walletKey).then((p) => !cancelled && setPrimaryKey(p));
    return () => {
      cancelled = true;
    };
  }, [walletKey]);

  // verified link on the primary; refetch whenever identity changes anywhere
  const loadLink = useCallback(async (key: string | null) => {
    if (!key) {
      setLink(null);
      return;
    }
    const found = await getRemiliaLink(key);
    setLink(found);
  }, []);
  useEffect(() => {
    setLink('unknown');
    void loadLink(primaryKey);
    const onChange = () => {
      if (primaryKey) invalidateRemiliaLink(primaryKey);
      invalidatePrimaryWalletCache();
      void loadLink(primaryKey);
    };
    window.addEventListener(IDENTITY_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(IDENTITY_CHANGED_EVENT, onChange);
  }, [primaryKey, loadLink]);

  // redirect-mode return (installed PWA / blocked popup)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    void runRedirectCompletion().then(({ link: created, error: err }) => {
      if (cancelled) return;
      if (created) {
        invalidatePrimaryWalletCache();
        emitIdentityChanged({ kind: 'linked', handle: created.handle });
      } else if (err) {
        const view = describeLinkError(err.code);
        if (!view.silent) setError(view);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const isPrimary = !!walletKey && !!primaryKey && walletKey === primaryKey;

  const signIn = useCallback(() => {
    if (!connectedAddress) return;
    setError(null);
    void signInConnectedWallet(connectedAddress, signMessageAsync).then((ok) => {
      if (ok) {
        void claimWalletConnectLeaderboardBonus(connectedAddress);
        emitIdentityChanged({ kind: 'signed' });
      }
    });
  }, [connectedAddress, signMessageAsync]);

  const linkRemilia = useCallback(() => {
    if (!walletKey || !primaryKey) return;
    if (!isPrimary) {
      setError(describeLinkError('use_primary'));
      return;
    }
    setError(null);
    setBusy(true);
    // No await before this call: the popup must open inside the click gesture.
    linkRemiliaAccount(primaryKey)
      .then((created) => {
        setLink(created);
        // Points the wallet may have been refused while unlinked (gate) — try again now.
        if (connectedAddress) void claimWalletConnectLeaderboardBonus(connectedAddress);
        emitIdentityChanged({ kind: 'linked', handle: created.handle });
      })
      .catch((e: unknown) => {
        const code = e instanceof RemiliaLinkError ? e.code : 'link_failed';
        const view = describeLinkError(code);
        if (!view.silent) setError(view);
      })
      .finally(() => setBusy(false));
  }, [walletKey, primaryKey, isPrimary, connectedAddress]);

  const act = useCallback(
    (action: IdentityAction) => {
      lastActionRef.current = action;
      switch (action) {
        case 'connect':
          void open({ view: 'Connect' });
          break;
        case 'signIn':
          signIn();
          break;
        case 'linkRemilia':
          linkRemilia();
          break;
        case 'switchWallet':
          void open({ view: 'Account' });
          break;
        case 'openProfile':
          setError(null);
          window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT));
          break;
        case 'retry':
          linkRemilia();
          break;
        default:
          break;
      }
    },
    [open, signIn, linkRemilia],
  );

  const model = useMemo(
    () =>
      deriveIdentity({
        walletConnected: !!walletKey,
        walletLabel: shortWallet(connectedAddress),
        authStatus,
        remiliaEnabled: REMILIA_LOGIN_ENABLED,
        primaryKnown: !!primaryKey,
        isPrimary,
        primaryLabel: shortWallet(primaryKey),
        link: link === 'unknown' ? 'unknown' : link ? 'linked' : 'none',
        linkedHandle: link && link !== 'unknown' ? link.handle : undefined,
        busy,
      }),
    [walletKey, connectedAddress, authStatus, primaryKey, isPrimary, link, busy],
  );

  return {
    ...model,
    walletKey,
    primaryKey,
    isPrimary,
    authStatus,
    link: link === 'unknown' ? null : link,
    busy,
    error,
    remiliaEnabled: REMILIA_LOGIN_ENABLED,
    act,
    dismissError: () => setError(null),
  };
}
