import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ModelAdapterRegistry } from './adapter-registry';
import { ModelCapabilityRegistryService } from './registry.service';
import { ModelResolverService } from './resolver.service';
import { ModelResolverServiceV2 } from './resolver-v2.service';
import { AiOrchestratorService } from './orchestrator.service';
import { ProviderHealthWriter } from './provider-health.writer';
import { LocalExtractiveAdapter } from './adapters/local-extractive.adapter';

/**
 * PS1 — the model registry module.
 *
 * Deliberately free of any product module: it may be imported by AI, planning or
 * discovery without creating a cycle, and it can be unit-tested with a fake
 * Prisma. The adapter set is registered explicitly here — that list is the whole
 * surface of code that can touch user text.
 */
@Module({
  imports: [PrismaModule],
  providers: [
    ModelCapabilityRegistryService,
    ModelResolverService,
    ModelResolverServiceV2,
    ProviderHealthWriter,
    AiOrchestratorService,
    {
      provide: ModelAdapterRegistry,
      useFactory: () => {
        const registry = new ModelAdapterRegistry();
        registry.register(new LocalExtractiveAdapter());
        return registry;
      },
    },
  ],
  exports: [
    ModelCapabilityRegistryService,
    ModelResolverService,
    ModelResolverServiceV2,
    ModelAdapterRegistry,
    ProviderHealthWriter,
    AiOrchestratorService,
  ],
})
export class ModelRegistryModule {}
