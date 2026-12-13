import { z } from 'zod';
import { Injectable } from '@nestjs/common';

/**
 * Zod schemas for the Discovery ingestion API — Discovery Service §6.
 */
@Injectable()
export class DiscoverySchemas {
  readonly suggestedEventIngest = z.object({
    source_event_id: z.string().min(1).max(255),
    title: z.string().min(1).max(500),
    description: z.string().max(5000).optional(),
    event_type: z.enum([
      'CINEMA', 'EXHIBITION', 'MEETING', 'CONCERT',
      'CLASS', 'SOCIAL', 'OTHER',
    ]),
    start_at: z.string().datetime(),
    end_at: z.string().datetime().optional(),
    all_day: z.boolean().optional().default(false),
    location: z.object({
      lat: z.number().min(-90).max(90).optional(),
      lon: z.number().min(-180).max(180).optional(),
      name: z.string().max(300).optional(),
      address: z.string().max(500).optional(),
    }).optional(),
    url: z.string().url().max(2000).optional(),
    price: z.number().int().min(0).optional(),
    discount_percent: z.number().int().min(0).max(100).optional(),
    metadata: z.record(z.string(), z.unknown()).optional().default({}),
  });

  readonly batchIngest = z.object({
    events: z.array(this.suggestedEventIngest).min(1).max(50),
  });
}

export type SuggestedEventIngest = z.infer<
  DiscoverySchemas['suggestedEventIngest']
>;
