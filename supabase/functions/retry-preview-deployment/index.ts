import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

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
    const { data: queued, error: queueError } = await serviceClient.rpc('queue_preview_deployment', { p_requested_by: auth.user.id }).single();
    if (queueError) throw queueError;
    let jobId = queued.job_id;
    let shouldTrigger = queued.should_trigger;
    if (!shouldTrigger) {
      const { data: existingJob, error: existingJobError } = await serviceClient
        .from('deployment_jobs')
        .select('id,status')
        .eq('id', jobId)
        .maybeSingle();
      if (existingJobError) throw existingJobError;
      shouldTrigger = Boolean(existingJob && (existingJob.status === 'queued' || existingJob.status === 'failed' || existingJob.status === 'canceled'));
    }
    if (!shouldTrigger) return Response.json({ status: 'queued', jobId, revision: queued.requested_revision }, { headers: corsHeaders });

    const { data: currentJob, error: currentJobError } = await serviceClient.from('deployment_jobs').select('id,status,attempts').eq('id', jobId).single();
    if (currentJobError) throw currentJobError;
    const { data: claimedJob, error: claimError } = await serviceClient.from('deployment_jobs')
      .update({ status: 'building', attempts: Number(currentJob.attempts || 0) + 1, started_at: new Date().toISOString(), completed_at: null, last_error: null })
      .eq('id', jobId).in('status', ['queued', 'failed', 'canceled']).select().maybeSingle();
    if (claimError) throw claimError;
    if (!claimedJob) return Response.json({ status: 'queued', jobId, revision: queued.requested_revision }, { headers: corsHeaders });
    const response = await fetch(hookUrl, { method: 'POST' });
    if (!response.ok) {
      await serviceClient.from('deployment_jobs').update({ status: 'failed', completed_at: new Date().toISOString(), last_error: `Deploy Hook returned ${response.status}` }).eq('id', jobId);
      await serviceClient.from('publication_state').update({ active_job_id: null }).eq('singleton', true);
      return Response.json({ error: 'Preview deployment retry failed.' }, { status: 502, headers: corsHeaders });
    }
    await serviceClient.from('deployment_jobs').update({ status: 'triggered' }).eq('id', jobId);
    return Response.json({ status: 'triggered', jobId, revision: queued.requested_revision }, { headers: corsHeaders });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Unexpected error.' }, { status: 500, headers: corsHeaders });
  }
});
