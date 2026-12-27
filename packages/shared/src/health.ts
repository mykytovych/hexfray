import { z } from 'zod';

/** State of a single dependency, as seen by one server instance. */
export const dependencyStatusSchema = z.enum(['up', 'down']);

/** Response body of `GET /api/ready`. */
export const readinessSchema = z.object({
  status: z.enum(['ready', 'unavailable']),
  checks: z.object({
    postgres: dependencyStatusSchema,
    redis: dependencyStatusSchema,
  }),
});

/** {@inheritDoc dependencyStatusSchema} */
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

/** {@inheritDoc readinessSchema} */
export type Readiness = z.infer<typeof readinessSchema>;
