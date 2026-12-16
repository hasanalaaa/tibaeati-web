import { z } from 'zod';

// Run before any schema is created. Even Zod's feature probe for generated validators
// triggers a policy violation under the app's self-only script policy.
z.config({ jitless: true });

export { z };
