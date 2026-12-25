import React, { useEffect, useState } from 'react';
import { subscribeLockSignals } from '../api';
import {
  type ClassifiedFileLoadError,
  classifyFileLoadError,
  fetchProtectedFileObjectUrl,
  isProtectedApiUrl,
  revokeTrackedObjectUrl,
} from '../services/authenticatedFiles';

export function useAuthenticatedObjectUrl(
  url: string | null | undefined,
  opts?: { enabled?: boolean; lockRevokeKey?: string | boolean; reloadNonce?: number }
): {
  resolvedUrl: string | null;
  loading: boolean;
  error: ClassifiedFileLoadError | null;
} {
  const enabled = opts?.enabled ?? true;
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!url || !enabled) return null;
    return isProtectedApiUrl(url) ? null : url;
  });
  const [loading, setLoading] = useState<boolean>(() => Boolean(url && enabled && isProtectedApiUrl(url)));
  const [error, setError] = useState<ClassifiedFileLoadError | null>(null);

  useEffect(() => {
    if (!url || !enabled) {
      setResolvedUrl(null);
      setLoading(false);
      setError(null);
      return;
    }

    if (!isProtectedApiUrl(url)) {
      setResolvedUrl(url);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    let ownedObjectUrl: string | null = null;
    const ctrl = new AbortController();

    setLoading(true);
    setError(null);
    setResolvedUrl(null);

    const unsubLock = subscribeLockSignals((kind) => {
      if (kind === 'app') {
        ctrl.abort();
        if (ownedObjectUrl) {
          revokeTrackedObjectUrl(ownedObjectUrl);
          ownedObjectUrl = null;
        }
        if (!cancelled) {
          setResolvedUrl(null);
          setLoading(false);
        }
      }
    });

    fetchProtectedFileObjectUrl(url, { signal: ctrl.signal })
      .then((objUrl) => {
        if (cancelled) {
          revokeTrackedObjectUrl(objUrl);
          return;
        }
        ownedObjectUrl = objUrl;
        setResolvedUrl(objUrl);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        const classified = classifyFileLoadError(err);
        if (classified.kind === 'aborted') return;
        setError(classified);
        setResolvedUrl(null);
        setLoading(false);
      });

    return () => {
      cancelled = true;
      unsubLock();
      ctrl.abort();
      if (ownedObjectUrl) {
        revokeTrackedObjectUrl(ownedObjectUrl);
        ownedObjectUrl = null;
      }
    };
  }, [url, enabled, opts?.lockRevokeKey, opts?.reloadNonce]);

  return { resolvedUrl, loading, error };
}

export interface AuthenticatedImgProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  fallback?: React.ReactNode;
}

export const AuthenticatedImg: React.FC<AuthenticatedImgProps> = ({
  src,
  fallback,
  alt,
  ...rest
}) => {
  const { resolvedUrl, loading, error } = useAuthenticatedObjectUrl(src);

  if (!src || loading) {
    if (fallback) return <>{fallback}</>;
    return (
      <div
        className={rest.className}
        style={{
          ...(rest.style || {}),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: 0.55,
          fontSize: '11px',
        }}
      >
        Loading...
      </div>
    );
  }

  if (error || !resolvedUrl) {
    if (fallback) return <>{fallback}</>;
    return (
      <div
        className={rest.className}
        style={{
          ...(rest.style || {}),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: 0.7,
          fontSize: '11px',
        }}
      >
        {error?.title || 'Unavailable'}
      </div>
    );
  }

  return <img {...rest} src={resolvedUrl} alt={alt || ''} />;
};
