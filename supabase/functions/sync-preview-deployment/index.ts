import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const activeStatuses = ['queued', 'triggered', 'building'];
const staleAfterMs = 15 * 60 * 1000;
const finishedStates = new Map([
  ['READY', 'succeeded'], ['ERROR', 'failed'], ['CANCELED', 'canceled'],
]);

const hospitalNewsCategoryKeys = new Set(['병원소식', '병원뉴스', '공지사항']);
const categoryNameKey = (name = '') => String(name).normalize('NFKC').replace(/[\s·ㆍ]/g, '');
const publicContentType = (post: Record<string, any>) => (
  post.content_type === 'hospital_news' || hospitalNewsCategoryKeys.has(categoryNameKey(post.category?.name))
    ? 'hospital_news'
    : post.content_type
);

const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

const routeSlug = (slug = '', id = '') => {
  const candidate = String(slug || '').trim();
  if (candidate && encodeURIComponent(candidate).length <= 96) return candidate;
  const compactId = String(id || '').replace(/[^a-z0-9]/gi, '').slice(0, 16);
  return compactId ? `post-${compactId.toLowerCase()}` : 'post-unknown';
};

const currentContentFingerprint = async (serviceClient: any) => {
  const { data, error } = await serviceClient
    .from('posts')
    .select('id,content_type,slug,category_id,status,published_at,updated_at,category:categories(name)')
    .eq('status', 'published')
    .not('published_at', 'is', null);
  if (error) throw error;
  const snapshot = (data || []).map((post: Record<string, any>) => ({
    id: String(post.id),
    contentType: publicContentType(post),
    slug: routeSlug(post.slug, post.id),
    categoryId: post.category_id || '',
    publishedAt: post.published_at || '',
    updatedAt: post.updated_at || '',
  })).sort((left: Record<string, string>, right: Record<string, string>) => left.id.localeCompare(right.id));
  return sha256(JSON.stringify(snapshot));
};

const deployedContentFingerprint = async (deploymentUrl: string) => {
  const headers: Record<string, string> = { 'cache-control': 'no-store' };
  const bypass = Deno.env.get('VERCEL_AUTOMATION_BYPASS_SECRET');
  if (bypass) headers['x-vercel-protection-bypass'] = bypass;
  const response = await fetch(`${deploymentUrl.replace(/\/$/, '')}/cms-build-manifest.json`, { headers });
  if (!response.ok) throw new Error(`The deployment build manifest could not be read (${response.status}).`);
  const manifest = await response.json();
  if (!manifest?.fingerprint || typeof manifest.fingerprint !== 'string') throw new Error('The deployment does not contain a valid CMS build manifest.');
  return manifest.fingerprint;
};

const isStale = (job: Record<string, unknown>) => {
  const startedAt = Date.parse(String(job.started_at || job.requested_at || ''));
  return Number.isFinite(startedAt) && Date.now() - startedAt >= staleAfterMs;
};

const failStaleJob = async (serviceClient: any, job: Record<string, unknown>, reason: string) => {
  const now = new Date().toISOString();
  const { data, error } = await serviceClient.from('deployment_jobs').update({
    status: 'failed',
    completed_at: now,
    last_error: reason,
  }).eq('id', job.id).in('status', activeStatuses).select().maybeSingle();
  if (error) throw error;
  if (data) {
    const { error: stateError } = await serviceClient.from('publication_state')
      .update({ active_job_id: null, updated_at: now })
      .eq('singleton', true)
      .eq('active_job_id', job.id);
    if (stateError) throw stateError;
  }
  return data || job;
};

const queueFreshSnapshot = async (serviceClient: any, job: Record<string, any>, reason: string) => {
  const now = new Date().toISOString();
  await serviceClient.from('deployment_jobs').update({
    status: 'failed', completed_at: now, last_error: reason,
  }).eq('id', job.id).in('status', activeStatuses);
  await serviceClient.from('publication_state').update({
    active_job_id: null, updated_at: now,
  }).eq('singleton', true).eq('active_job_id', job.id);
  const { data: pending, error } = await serviceClient.rpc('start_pending_preview_deployment').maybeSingle();
  if (error) throw error;
  if (!pending?.job_id) return null;
  const { data: pendingJob, error: jobError } = await serviceClient.from('deployment_jobs').select('*').eq('id', pending.job_id).single();
  if (jobError) throw jobError;
  return triggerDeployHook(serviceClient, pendingJob);
};

const triggerDeployHook = async (serviceClient: any, job: Record<string, unknown>) => {
  const hookUrl = Deno.env.get('VERCEL_PREVIEW_DEPLOY_HOOK_URL');
  if (!hookUrl) throw new Error('Preview Deploy Hook is not configured.');
  const now = new Date().toISOString();
  const { data: claimedJob, error: claimError } = await serviceClient.from('deployment_jobs')
    .update({ status: 'building', attempts: Number(job.attempts || 0) + 1, started_at: now, completed_at: null, last_error: null })
    .eq('id', job.id).eq('status', 'queued').select().maybeSingle();
  if (claimError) throw claimError;
  if (!claimedJob) return job;
  const response = await fetch(hookUrl, { method: 'POST' });
  if (!response.ok) {
    await serviceClient.from('deployment_jobs').update({ status: 'failed', completed_at: now, last_error: `Deploy Hook returned ${response.status}` }).eq('id', job.id);
    await serviceClient.from('publication_state').update({ active_job_id: null, updated_at: now }).eq('singleton', true);
    throw new Error(`Deploy Hook returned ${response.status}.`);
  }
  const deployHookResponse = (await response.text()).slice(0, 1000);
  const { data, error } = await serviceClient.from('deployment_jobs').update({
    status: 'triggered',
    metadata: { deployHookResponse },
  }).eq('id', job.id).select().single();
  if (error) throw error;
  return data;
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authorization = request.headers.get('Authorization');
    if (!authorization) throw new Error('Authentication is required.');
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } } });
    const serviceClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth.user) throw new Error('Invalid user session.');
    const { data: isAdmin, error: adminError } = await userClient.rpc('is_content_admin');
    if (adminError || !isAdmin) return Response.json({ error: 'Administrator access is required.' }, { status: 403, headers: corsHeaders });

    const { data: state, error: stateError } = await serviceClient.from('publication_state').select('*').eq('singleton', true).single();
    if (stateError) throw stateError;
    let { data: job, error: jobError } = state.active_job_id
      ? await serviceClient.from('deployment_jobs').select('*').eq('id', state.active_job_id).maybeSingle()
      : await serviceClient.from('deployment_jobs').select('*').in('status', activeStatuses).order('requested_at', { ascending: false }).limit(1).maybeSingle();
    if (jobError) throw jobError;

    if (!job && Number(state.requested_revision) > Number(state.deployed_revision)) {
      const { data: mostRecent } = await serviceClient.from('deployment_jobs')
        .select('*')
        .eq('requested_revision', state.requested_revision)
        .in('status', ['failed', 'canceled'])
        .order('requested_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      // Failed work waits for an explicit administrator retry. This prevents a
      // broken Vercel credential or hook from spinning an endless deploy loop.
      if (mostRecent) return Response.json({ state, job: mostRecent }, { headers: corsHeaders });
      const { data: pending, error: pendingError } = await serviceClient.rpc('start_pending_preview_deployment').maybeSingle();
      if (pendingError) throw pendingError;
      if (pending?.job_id) {
        const result = await serviceClient.from('deployment_jobs').select('*').eq('id', pending.job_id).single();
        if (result.error) throw result.error;
        job = result.data;
      }
    }
    if (job?.status === 'queued') job = await triggerDeployHook(serviceClient, job);

    const token = Deno.env.get('VERCEL_API_TOKEN');
    const projectId = Deno.env.get('VERCEL_PREVIEW_PROJECT_ID');
    if (!job || !token || !projectId) {
      return Response.json({ state, job, configurationError: job && (!token || !projectId) ? 'VERCEL_API_TOKEN and VERCEL_PREVIEW_PROJECT_ID are required to confirm deployment completion.' : null }, { headers: corsHeaders });
    }

    const query = new URLSearchParams({ projectId, limit: '20' });
    const teamId = Deno.env.get('VERCEL_TEAM_ID');
    if (teamId) query.set('teamId', teamId);
    const response = await fetch(`https://api.vercel.com/v6/deployments?${query}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) {
      const credentialError = response.status === 401 || response.status === 403;
      if (credentialError || isStale(job)) {
        const reason = credentialError
          ? `Vercel API authentication failed (${response.status}). Check the Preview API token and project ID.`
          : `Vercel API returned ${response.status} while confirming a deployment for over 15 minutes.`;
        const staleJob = await failStaleJob(serviceClient, job, reason);
        const { data: latestState } = await serviceClient.from('publication_state').select('*').eq('singleton', true).single();
        return Response.json({ state: latestState, job: staleJob }, { headers: corsHeaders });
      }
      // Temporary Vercel API outages must not turn the CMS polling loop into a
      // stream of 500s. Keep the job active for the bounded stale timeout.
      return Response.json({
        state,
        job,
        status: 'vercel_api_error',
        configurationError: `Vercel API returned ${response.status}; the deployment will be checked again automatically.`,
      }, { headers: corsHeaders });
    }
    const payload = await response.json();
    const startedAt = Date.parse(job.started_at || job.requested_at || new Date().toISOString()) - 5000;
    const deployment = (payload.deployments || [])
      .filter((entry: Record<string, unknown>) => Number(entry.createdAt || 0) >= startedAt)
      .sort((left: Record<string, unknown>, right: Record<string, unknown>) => Number(left.createdAt || 0) - Number(right.createdAt || 0))[0];
    if (!deployment) {
      if (isStale(job)) {
        const staleJob = await failStaleJob(serviceClient, job, 'Vercel did not report a deployment within 15 minutes. Use the retry button after checking Vercel.');
        const { data: latestState } = await serviceClient.from('publication_state').select('*').eq('singleton', true).single();
        return Response.json({ state: latestState, job: staleJob }, { headers: corsHeaders });
      }
      return Response.json({ state, job, status: 'waiting_for_vercel' }, { headers: corsHeaders });
    }

    const vercelState = String(deployment.readyState || deployment.state || '').toUpperCase();
    const status = finishedStates.get(vercelState) || 'building';
    const deploymentUrl = deployment.url ? `https://${String(deployment.url).replace(/^https?:\/\//, '')}` : null;
    const now = new Date().toISOString();
    if (status === 'succeeded' && deploymentUrl) {
      const [liveFingerprint, buildFingerprint] = await Promise.all([
        currentContentFingerprint(serviceClient),
        deployedContentFingerprint(deploymentUrl),
      ]);
      if (liveFingerprint !== buildFingerprint) {
        const nextJob = await queueFreshSnapshot(
          serviceClient,
          job,
          'Published CMS content changed while this deployment was building; a fresh Preview deployment was queued automatically.',
        );
        const { data: refreshedState } = await serviceClient.from('publication_state').select('*').eq('singleton', true).single();
        return Response.json({ state: refreshedState, job: nextJob, status: 'refreshing_snapshot' }, { headers: corsHeaders });
      }
    }
    const update = { status, deployment_id: deployment.uid || null, deployment_url: deploymentUrl, completed_at: status === 'building' ? null : now, last_error: status === 'failed' ? 'Vercel reported an unsuccessful deployment.' : null };
    const { data: updatedJob, error: updateError } = await serviceClient.from('deployment_jobs').update(update).eq('id', job.id).select().single();
    if (updateError) throw updateError;
    if (status === 'succeeded') {
      await serviceClient.from('publication_state').update({ deployed_revision: job.requested_revision, active_job_id: null, updated_at: now }).eq('singleton', true);
    } else if (status === 'failed' || status === 'canceled') {
      await serviceClient.from('publication_state').update({ active_job_id: null, updated_at: now }).eq('singleton', true);
    }
    const { data: latestState } = await serviceClient.from('publication_state').select('*').eq('singleton', true).single();
    // A second publish can arrive while Vercel builds the first one. Start the
    // coalesced follow-up immediately rather than waiting for a webhook.
    if (status === 'succeeded' && Number(latestState?.requested_revision) > Number(latestState?.deployed_revision)) {
      const { data: pending, error: pendingError } = await serviceClient.rpc('start_pending_preview_deployment').maybeSingle();
      if (pendingError) throw pendingError;
      if (pending?.job_id) {
        const { data: pendingJob, error: pendingJobError } = await serviceClient.from('deployment_jobs').select('*').eq('id', pending.job_id).single();
        if (pendingJobError) throw pendingJobError;
        const triggeredJob = await triggerDeployHook(serviceClient, pendingJob);
        const { data: refreshedState } = await serviceClient.from('publication_state').select('*').eq('singleton', true).single();
        return Response.json({ state: refreshedState, job: triggeredJob }, { headers: corsHeaders });
      }
    }
    return Response.json({ state: latestState, job: updatedJob }, { headers: corsHeaders });
  } catch (error) {
    console.error('Preview deployment synchronization failed:', error);
    return Response.json({ error: error instanceof Error ? error.message : 'Unexpected error.' }, { status: 500, headers: corsHeaders });
  }
});
