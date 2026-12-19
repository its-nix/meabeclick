import { isRedirect, json } from '$server/runtime-responses.ts';
import type { OnboardingSubmission } from '$lib/frontend-auth-contract.ts';
import { submitOnboarding } from '$server/page-data/onboarding.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const POST: RequestHandler = async (event) => {
  const headers = { 'Cache-Control': 'no-store' };
  const html = event.request.headers.get('accept')?.includes('text/html');
  if (event.request.headers.get('origin') !== event.url.origin) {
    return json({ error: 'הבקשה לא תקפה' }, { status: 403, headers });
  }
  try {
    const failure = await submitOnboarding(event);
    if (html) {
      const issue = failure.status === 409 ? 'conflict' : 'details';
      return new Response(null, { status: 303, headers: { ...headers, Location: `/onboarding?issue=${issue}` } });
    }
    return json({ error: failure.data.error }, { status: failure.status, headers });
  } catch (result) {
    if (!isRedirect(result)) throw result;
    if (html) {
      return new Response(null, { status: result.status, headers: { ...headers, Location: result.location } });
    }
    const body: OnboardingSubmission = {
      destination: result.location,
      completed: !result.location.startsWith('/portal?authError='),
    };
    return json(body, { headers });
  }
};
