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
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth.user) throw new Error('Invalid user session.');

    const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: admin, error: adminError } = await service.from('content_admins').select('user_id').eq('user_id', auth.user.id).maybeSingle();
    if (adminError || !admin) return Response.json({ error: 'Administrator access is required.' }, { status: 403, headers: corsHeaders });

    const { postId } = await request.json();
    if (!postId) return Response.json({ error: 'A post ID is required.' }, { status: 400, headers: corsHeaders });
    const { data: post, error: postError } = await service.from('posts').select('id, status').eq('id', postId).maybeSingle();
    if (postError || !post || post.status !== 'published') {
      return Response.json({ error: 'Only published posts can be deployed.' }, { status: 400, headers: corsHeaders });
    }

    const hookUrl = Deno.env.get('VERCEL_PREVIEW_DEPLOY_HOOK_URL');
    if (!hookUrl) return Response.json({ error: 'Preview Deploy Hook is not configured.' }, { status: 503, headers: corsHeaders });
    const { data: queued, error: queueError } = await service.rpc('queue_preview_deployment', { p_requested_by: auth.user.id }).single();
    if (queueError) throw queueError;
    if (!queued.should_trigger) return Response.json({ status: 'queued', jobId: queued.job_id, revision: queued.requested_revision }, { headers: corsHeaders });

    const hookResponse = await fetch(hookUrl, { method: 'POST' });
    if (!hookResponse.ok) {
      await service.from('deployment_jobs').update({ status: 'failed', attempts: 1, completed_at: new Date().toISOString(), last_error: `Deploy Hook returned ${hookResponse.status}` }).eq('id', queued.job_id);
      await service.from('publication_state').update({ active_job_id: null }).eq('singleton', true);
      return Response.json({ error: 'Preview deployment request failed.' }, { status: 502, headers: corsHeaders });
    }
    const responseText = await hookResponse.text();
    await service.from('deployment_jobs').update({ status: 'triggered', attempts: 1, started_at: new Date().toISOString(), metadata: { deployHookResponse: responseText.slice(0, 1000) } }).eq('id', queued.job_id);
    return Response.json({ status: 'triggered', jobId: queued.job_id, revision: queued.requested_revision }, { headers: corsHeaders });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Unexpected error.' }, { status: 500, headers: corsHeaders });
  }
});
