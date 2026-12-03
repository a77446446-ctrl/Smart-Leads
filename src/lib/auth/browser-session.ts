import { writeNewsFeedCache } from '@/lib/news-feed-cache';
import { publicationLoginTarget } from '@/lib/publication-links';
import { useUser } from '@/store/useUser';

let redirecting = false;

export function redirectOnExpiredSession(response: Response): boolean {
  if (response.status !== 401) return false;
  if (redirecting) return true;

  redirecting = true;
  const { user, logout } = useUser.getState();
  if (user) writeNewsFeedCache(user.id, []);
  logout();
  const { pathname, search } = window.location;
  const params = new URLSearchParams({ error: 'session_expired' });
  const destination = publicationLoginTarget(pathname + search);
  if (destination) params.set('next', destination);
  window.location.replace(`/login?${params}`);
  return true;
}
