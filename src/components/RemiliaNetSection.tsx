import React, { useCallback, useEffect, useState } from 'react';
import { REMILIA_LEADERBOARD_GATE, REMILIA_LOGIN_ENABLED, REMILIA_ORIGIN } from '../config/remiliaNet';
import { linkRemiliaAccount, RemiliaLinkError, unlinkRemiliaAccount } from '../remiliaAuth';
import { getRemiliaLink, type RemiliaLink } from '../remiliaLink';
import { fetchRemiliaPublicProfile, type RemiliaPublicProfile } from '../remiliaNet';
import {
  linuxNotesButtonStyle,
  linuxNotesHeaderStyle,
  linuxNotesPillStyle,
  linuxNotesSectionStyle,
  linuxNotesSubtleTextStyle,
} from './linuxNotesTheme';

/**
 * RemiliaNET account panel on the player profile.
 *
 * Only a verified link is ever shown or stored — a self-typed handle would let
 * anyone wear someone else's name and pfp on the leaderboard, which is exactly
 * what signing in is for. The extra colour (achievements, social credit) comes
 * from the public API, which needs no token.
 *
 * `?remiliapreview=<handle>` renders the card from public data without a link,
 * for working on the UI before a login client id exists. Dev affordance only:
 * it never writes anything and never affects the leaderboard.
 */
const RemiliaNetSection: React.FC<{
  isMobile: boolean;
  isOwnProfile: boolean;
  walletKey: string | null;
}> = ({ isMobile, isOwnProfile, walletKey }) => {
  const [link, setLink] = useState<RemiliaLink | null>(null);
  const [publicProfile, setPublicProfile] = useState<RemiliaPublicProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const previewHandle =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('remiliapreview')
      : null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const found = walletKey ? await getRemiliaLink(walletKey) : null;
      if (cancelled) return;
      setLink(found);
      setLoaded(true);
      const handle = found?.handle || previewHandle;
      if (handle) {
        const p = await fetchRemiliaPublicProfile(handle);
        if (!cancelled) setPublicProfile(p);
      } else {
        setPublicProfile(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [walletKey, previewHandle]);

  const onLink = useCallback(async () => {
    if (!walletKey) return;
    setBusy(true);
    setError(null);
    try {
      const created = await linkRemiliaAccount(walletKey);
      setLink(created);
      setPublicProfile(await fetchRemiliaPublicProfile(created.handle));
    } catch (err) {
      const e = err as RemiliaLinkError;
      // Closing the popup is a decision, not a failure — say nothing.
      if (e?.code !== 'popup_closed') setError(e?.message || 'Linking failed.');
    } finally {
      setBusy(false);
    }
  }, [walletKey]);

  const onUnlink = useCallback(async () => {
    if (!walletKey) return;
    setBusy(true);
    setError(null);
    try {
      await unlinkRemiliaAccount(walletKey);
      setLink(null);
      setPublicProfile(null);
    } catch (err) {
      setError((err as Error)?.message || 'Could not unlink.');
    } finally {
      setBusy(false);
    }
  }, [walletKey]);

  if (!walletKey) return null;
  // Say nothing until the link lookup lands, or the sign-in button flashes on
  // profiles that turn out to be linked (and on other people's profiles).
  if (!loaded && !previewHandle) return null;
  // Nothing to show a visitor on an unlinked profile, and nothing to offer if
  // login is not configured yet.
  if (!link && !previewHandle && (!isOwnProfile || !REMILIA_LOGIN_ENABLED)) return null;

  const sectionStyle = linuxNotesSectionStyle(isMobile);
  const buttonStyle = linuxNotesButtonStyle(isMobile);
  const shown = publicProfile;
  const handle = link?.handle || shown?.handle || previewHandle || '';

  return (
    <div style={{ ...sectionStyle, marginBottom: '20px', width: '100%', maxWidth: '600px' }}>
      <h4 style={{ ...linuxNotesHeaderStyle(isMobile), marginBottom: 8 }}>RemiliaNET</h4>

      {handle ? (
        <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
          {shown?.pfpUrl && (
            <img
              src={shown.pfpUrl}
              alt=""
              width={isMobile ? 44 : 56}
              height={isMobile ? 44 : 56}
              style={{
                borderRadius: '4px',
                border: '1px solid #bbb',
                background: '#fff',
                objectFit: 'cover',
                imageRendering: 'pixelated',
              }}
            />
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                flexWrap: 'wrap',
                fontSize: isMobile ? '12px' : '13px',
              }}
            >
              <a
                href={`${REMILIA_ORIGIN}/${encodeURIComponent(handle)}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#123', fontWeight: 'bold' }}
              >
                {shown?.displayName || handle}
              </a>
              <span style={{ color: '#888' }}>@{handle}</span>
              <span
                style={{
                  ...linuxNotesPillStyle(isMobile),
                  background: link ? '#1f6f3f' : '#8a8a8a',
                  color: '#fff',
                }}
              >
                {link ? 'VERIFIED' : 'PREVIEW'}
              </span>
            </div>

            {shown && (
              <div style={{ ...linuxNotesSubtleTextStyle(isMobile), marginTop: '4px' }}>
                {shown.socialCredit} social credit · {shown.achievementsCount} achievements ·{' '}
                {shown.friendCount} friends
              </div>
            )}

            {shown && shown.achievements.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '4px',
                  marginTop: '6px',
                }}
              >
                {shown.achievements.slice(0, 6).map((a) => (
                  <span
                    key={a.id}
                    title={
                      a.ownershipPercentage != null
                        ? `${a.description} — ${(a.ownershipPercentage * 100).toFixed(1)}% of users`
                        : a.description
                    }
                    style={{
                      ...linuxNotesPillStyle(isMobile),
                      background: '#e8f4ec',
                      color: '#123',
                      border: '1px solid #b9d6c4',
                    }}
                  >
                    {a.title}
                  </span>
                ))}
              </div>
            )}

            {isOwnProfile && link && (
              <button
                onClick={() => void onUnlink()}
                disabled={busy}
                style={{
                  ...buttonStyle,
                  marginTop: '8px',
                  padding: '1px 6px',
                  background: '#c0392b',
                  color: '#fff',
                  cursor: busy ? 'default' : 'pointer',
                  fontSize: isMobile ? '9px' : '10px',
                  opacity: busy ? 0.5 : 1,
                }}
              >
                Unlink
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div style={{ ...linuxNotesSubtleTextStyle(isMobile), marginBottom: '8px' }}>
            {REMILIA_LEADERBOARD_GATE
              ? 'Link your RemiliaNET account to earn leaderboard points.'
              : 'Link your RemiliaNET account to show your handle and pfp across lawb.xyz.'}
          </div>
          <button
            onClick={() => void onLink()}
            disabled={busy}
            style={{
              ...buttonStyle,
              background: '#2f6f5b',
              color: '#fff',
              cursor: busy ? 'default' : 'pointer',
              fontSize: isMobile ? '11px' : '12px',
              opacity: busy ? 0.5 : 1,
            }}
          >
            {busy ? 'Signing in…' : 'Sign in with RemiliaNET'}
          </button>
        </>
      )}

      {error && (
        <div style={{ marginTop: '6px', color: '#c0392b', fontSize: isMobile ? '10px' : '11px' }}>
          {error}
        </div>
      )}
    </div>
  );
};

export default RemiliaNetSection;
