import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { z } from 'astro/zod';

export const collections = {
	docs: defineCollection({
		loader: docsLoader(),
		schema: docsSchema({
			extend: z.object({
				/** Learner level — drives sidebar badges and path filtering. */
				level: z.enum(['beginner', 'middle', 'advanced']).optional(),
				/** Module directory this lesson belongs to, e.g. "03-tactical-patterns". */
				module: z.string().optional(),
				/** Position inside the module (with module, drives prev/next). */
				order: z.number().int().optional(),
				/** Rough reading time for the lesson. */
				estMinutes: z.number().int().default(10),
				/** Slugs that should be read first. */
				prerequisites: z.array(z.string()).default([]),
				/** Game cards used by this lesson, e.g. "primary/value-object". */
				cards: z.array(z.string()).default([]),
				/** Slug of the practice workshop for this lesson. */
				workshop: z.string().optional(),
				/** Lesson includes an AI-practice block (prompt + card). */
				aiPractice: z.boolean().default(false),
				/** Optional companion video. */
				videoUrl: z.string().url().optional(),
				/** Internal editorial review status (not rendered on the site). */
				reviewStatus: z.enum(['draft', 'in-progress', 'reviewed', 'needs-en-sync', 'deprecated']).optional(),
				/** Date of the last editorial review (YYYY-MM-DD). */
				reviewedAt: z.coerce.date().optional(),
				/** Interactive preferences/decision questionnaire status (internal tracking). */
				questionnaire: z.enum(['done', 'pending', 'na']).optional(),
				/** Short internal note about what was reviewed or still pending. */
				reviewNotes: z.string().optional(),
			}),
		}),
	}),
};
