const required = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'CMS_PREVIEW_ADMIN_EMAIL', 'CMS_PREVIEW_ADMIN_PASSWORD'];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  throw new Error(`Preview CMS test requires: ${missing.join(', ')}`);
}

const baseUrl = process.env.SUPABASE_URL.replace(/\/$/, '');
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const headers = { apikey: publishableKey, 'Content-Type': 'application/json' };

const authResponse = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ email: process.env.CMS_PREVIEW_ADMIN_EMAIL, password: process.env.CMS_PREVIEW_ADMIN_PASSWORD })
});
if (!authResponse.ok) throw new Error(`Preview admin login failed (${authResponse.status}).`);
const session = await authResponse.json();
const adminHeaders = { ...headers, Authorization: `Bearer ${session.access_token}` };

const assertStatus = async (label, response, expected) => {
  if (response.status !== expected) {
    const detail = await response.text();
    throw new Error(`${label}: expected ${expected}, received ${response.status}: ${detail}`);
  }
};

const anonymousDraft = await fetch(`${baseUrl}/rest/v1/posts?select=id&status=eq.draft&limit=1`, { headers });
await assertStatus('Anonymous draft query', anonymousDraft, 200);
const anonymousDraftRows = await anonymousDraft.json();
if (anonymousDraftRows.length) throw new Error('Anonymous users can read draft posts.');

const adminPosts = await fetch(`${baseUrl}/rest/v1/posts?select=id,status&limit=1`, { headers: adminHeaders });
await assertStatus('Admin post query', adminPosts, 200);

console.log(JSON.stringify({
  ok: true,
  anonymousDraftRows: anonymousDraftRows.length,
  adminReadable: true
}, null, 2));
