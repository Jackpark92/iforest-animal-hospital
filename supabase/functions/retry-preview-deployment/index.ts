import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const maxRetryAttempts = 3;

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authorization = request.headers.get('Authorization');
    if (!authorization) throw new Error('Authentication is required.');
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } } });
    const serviceClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth.user) throw new Error('Invalid user session.');

    const { data: isAdmin, error: adminError } = await userClient.rpc('is_content_admin');
    if (adminError || !isAdmin) return Response.json({ error: 'Administrator access is required.' }, { status: 403, headers: corsHeaders });

    const hookUrl = Deno.env.get('VERCEL_PREVIEW_DEPLOY_HOOK_URL');
    if (!hookUrl) return Response.json({ error: 'Preview Deploy Hook is not configured.' }, { status: 503, headers: corsHeaders });
    const { data: state, error: stateError } = await serviceClient.from('publication_state').select('*').eq('singleton', true).single();
    if (stateError) throw stateError;
    let { data: currentJob, error: currentJobError } = await serviceClient.from('deployment_jobs')
      .select('id,status,attempts,requested_revision')
      .eq('requested_revision', state.requested_revision)
      .in('status', ['failed', 'canceled'])
      .order('requested_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (currentJobError) throw currentJobError;
    if (!currentJob) {
      const { data: queued, error: queueError } = await serviceClient.rpc('queue_preview_deployment', { p_requested_by: auth.user.id }).single();
      if (queueError) throw queueError;
      const { data: queuedJob, error: queuedJobError } = await serviceClient.from('deployment_jobs').select('id,status,attempts,requested_revision').eq('id', queued.job_id).single();
      if (queuedJobError) throw queuedJobError;
      currentJob = queuedJob;
    }
    if (Number(currentJob.attempts || 0) >= maxRetryAttempts) {
      return Response.json({ error: 'This Preview deployment has already reached the safe retry limit (3). Check the Vercel project settings before retrying again.' }, { status: 409, headers: corsHeaders });
    }
    const jobId = currentJob.id;
    if (currentJobError) throw currentJobError;
    const { data: claimedJob, error: claimError } = await serviceClient.from('deployment_jobs')
      // A retry must bind to the new Vercel deployment, never the failed one.
      .update({ status: 'building', attempts: Number(currentJob.attempts || 0) + 1, started_at: new Date().toISOString(), completed_at: null, last_error: null, deployment_id: null, deployment_url: null })
      .eq('id', jobId).in('status', ['queued', 'failed', 'canceled']).select().maybeSingle();
    if (claimError) throw claimError;
    if (!claimedJob) return Response.json({ status: 'queued', jobId, revision: currentJob.requested_revision }, { headers: corsHeaders });
    const response = await fetch(hookUrl, { method: 'POST' });
    if (!response.ok) {
      await serviceClient.from('deployment_jobs').update({ status: 'failed', completed_at: new Date().toISOString(), last_error: `Deploy Hook returned ${response.status}` }).eq('id', jobId);
      await serviceClient.from('publication_state').update({ active_job_id: null }).eq('singleton', true);
      return Response.json({ error: 'Preview deployment retry failed.' }, { status: 502, headers: corsHeaders });
    }
    await serviceClient.from('publication_state').update({ active_job_id: jobId, updated_at: new Date().toISOString() }).eq('singleton', true);
    await serviceClient.from('deployment_jobs').update({ status: 'triggered' }).eq('id', jobId);
    return Response.json({ status: 'triggered', jobId, revision: currentJob.requested_revision }, { headers: corsHeaders });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Unexpected error.' }, { status: 500, headers: corsHeaders });
  }
});
