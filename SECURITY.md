# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **My Performance**, please **do not** open a public GitHub issue.

Instead, please report it privately via **GitHub Security Advisories** (under the repository's *Security* tab → *Report a vulnerability*) or contact the repository maintainer (`@pfurtschellermoritz-web`) directly.

Please include:
- A clear description of the issue and potential impact.
- Steps to reproduce or affected files/endpoints.
- Any suggested fix, if available.

## Security Design Principles

This repository follows these core security practices:
- **No Secrets in Source Control:** API keys, OAuth client secrets, service role keys, and `.env` files are never committed to Git. `.env.example` contains placeholders only.
- **Row Level Security (RLS):** Client access (`authenticated`) to user data in Supabase is strictly scoped to `auth.uid() = user_id`.
- **Server-Side Sensitive Operations:** Strava OAuth tokens (`strava_connections`, `strava_oauth_states`), Gemini API calls, and validated writes to training plans are handled exclusively in Supabase Edge Functions using `service_role` after verifying the caller's Supabase JWT.
- **Read-Only Strava Scopes:** Only `read,activity:read` and optional `read,activity:read_all` are permitted; write scopes are excluded.
