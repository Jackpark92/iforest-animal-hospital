import { createClient } from 'npm:@supabase/supabase-js@2';

const jsonHeaders = { 'Content-Type': 'application/json' };
const encoder = new TextEncoder();

const constantTimeEquals = (left: string, right: string) => {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) mismatch |= (a[index] || 0) ^ (b[index] || 0);
  return mismatch === 0;
};

const sha = async (algorithm: AlgorithmIdentifier, secret: string, value: string) => {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: algorithm }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

const bodyHash = async (value: string) => {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

const deploymentFrom = (event: Record<string, unknown>) => {
  const payload = event.payload as Record<string, unknown> | undefined;
  const data = event.data as Record<string, unknown> | undefined;
  return (payload?.deployment || data?.deployment || event.deployment || {}) as Record<string, unknown>;
};

const projectIdFrom = (event: Record<string, unknown>) => {
  const payload = event.payload as Record<string, unknown> | undefined;
  const data = event.data as Record<string, unknown> | undefined;
  const project = (payload?.project || data?.project || event.project || {}) as Record<string, unknown>;
  return String(project.id || event.projectId || '');
};

const eventTypeFrom = (event: Record<string, unknown>, request: Request) => String(
  event.type || event.event || event.eventType || request.headers.get('x-vercel-event') || ''
);

const triggerDeployHook = async (service: ReturnType<typeof createClient>, jobId: string) => {
  const hookUrl = Deno.env.get('VERCEL_PREVIEW_DEPLOY_HOOK_URL');
  if (!hookUrl) throw new Error('Preview Deploy Hook is not configured.');
  const response = await fetch(hookUrl, { method: 'POST' });
  if (!response.ok) {
    await service.from('deployment_jobs').update({ status: 'failed', completed_at: new Date().toISOString(), last_error: `Deploy Hook returned ${response.status}` }).eq('id', jobId);
    await service.from('publication_state').update({ active_job_id: null, updated_at: new Date().toISOString() }).eq('active_job_id', jobId);
    throw new Error(`Deploy Hook returned ${response.status}.`);
  }
  const responseText = await response.text();
  await service.from('deployment_jobs').update({
    status: 'triggered',
    attempts: 1,
    started_at: new Date().toISOString(),
    metadata: { deployHookResponse: responseText.slice(0, 1000) },
  }).eq('id', jobId);
};

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  try {
    const secret = Deno.env.get('VERCEL_WEBHOOK_SECRET');
    const projectId = Deno.env.get('VERCEL_PREVIEW_PROJECT_ID');
    if (!secret || !projectId) throw new Error('Vercel webhook configuration is incomplete.');

    const rawBody = await request.text();
    const suppliedSignature = (request.headers.get('x-vercel-signature') || '').replace(/^sha1=/i, '').toLowerCase();
    const expectedSignature = await sha('SHA-1', secret, rawBody);
    if (!suppliedSignature || !constantTimeEquals(suppliedSignature, expectedSignature)) {
      return new Response('Invalid webhook signature', { status: 401 });
    }

    const event = JSON.parse(rawBody) as Record<string, unknown>;
    if (projectIdFrom(event) !== projectId) return Response.json({ ignored: 'other-project' }, { headers: jsonHeaders });
    const eventType = eventTypeFrom(event, request);
    const eventId = String(event.id || event.eventId || await bodyHash(rawBody));
    const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { error: eventError } = await service.from('webhook_events').insert({ provider: 'vercel', event_id: eventId, event_type: eventType || 'unknown', payload: event });
    if (eventError?.code === '23505') return Response.json({ duplicate: true }, { headers: jsonHeaders });
    if (eventError) throw eventError;

    const deployment = deploymentFrom(event);
    const deploymentId = String(deployment.id || '');
    const deploymentUrl = String(deployment.url || '');
    const state = await service.from('publication_state').select('active_job_id, requested_revision, deployed_revision').eq('singleton', true).single();
    if (state.error) throw state.error;

    if (eventType === 'deployment.created' && state.data.active_job_id) {
      const job = await service.from('deployment_jobs').select('id, status, started_at').eq('id', state.data.active_job_id).maybeSingle();
      const isFreshTrigger = job.data?.status === 'triggered' && job.data.started_at && Date.now() - Date.parse(job.data.started_at) < 5 * 60 * 1000;
      if (isFreshTrigger) {
        await service.from('deployment_jobs').update({ status: 'building', deployment_id: deploymentId || null, deployment_url: deploymentUrl || null }).eq('id', job.data.id);
        return Response.json({ status: 'building', jobId: job.data.id }, { headers: jsonHeaders });
      }
      return Response.json({ ignored: 'no-matching-cms-job' }, { headers: jsonHeaders });
    }

    if (!deploymentId) return Response.json({ ignored: 'missing-deployment-id' }, { headers: jsonHeaders });
    const jobResult = await service.from('deployment_jobs').select('id, requested_revision').eq('deployment_id', deploymentId).maybeSingle();
    if (jobResult.error) throw jobResult.error;
    if (!jobResult.data) return Response.json({ ignored: 'unknown-deployment' }, { headers: jsonHeaders });

    if (eventType === 'deployment.ready' || eventType === 'deployment.succeeded') {
      const completedAt = new Date().toISOString();
      await service.from('deployment_jobs').update({ status: 'succeeded', deployed_revision: jobResult.data.requested_revision, completed_at: completedAt, deployment_url: deploymentUrl || null, last_error: null }).eq('id', jobResult.data.id);
      await service.from('publication_state').update({ deployed_revision: jobResult.data.requested_revision, active_job_id: null, updated_at: completedAt }).eq('active_job_id', jobResult.data.id);

      const next = await service.rpc('start_pending_preview_deployment').maybeSingle();
      if (next.error) throw next.error;
      if (next.data?.should_trigger) await triggerDeployHook(service, next.data.job_id);
      return Response.json({ status: 'succeeded', jobId: jobResult.data.id, followUpQueued: Boolean(next.data?.should_trigger) }, { headers: jsonHeaders });
    }

    if (eventType === 'deployment.error' || eventType === 'deployment.canceled') {
      const failedStatus = eventType === 'deployment.canceled' ? 'canceled' : 'failed';
      await service.from('deployment_jobs').update({ status: failedStatus, completed_at: new Date().toISOString(), deployment_url: deploymentUrl || null, last_error: `Vercel ${eventType}` }).eq('id', jobResult.data.id);
      await service.from('publication_state').update({ active_job_id: null, updated_at: new Date().toISOString() }).eq('active_job_id', jobResult.data.id);
      return Response.json({ status: failedStatus, jobId: jobResult.data.id }, { headers: jsonHeaders });
    }

    return Response.json({ ignored: 'unsupported-event' }, { headers: jsonHeaders });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Unexpected error.' }, { status: 500, headers: jsonHeaders });
  }
});
