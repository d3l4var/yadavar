import { Injectable } from '@nestjs/common';
import { ModelAdapterError, type ModelAdapter } from './adapter';

/**
 * PS1 — provider code → adapter instance.
 *
 * The registry resolves a *model*; this map turns it into something callable.
 * A model whose provider has no adapter is a configuration error, not a runtime
 * surprise: `get()` throws ADAPTER_NOT_FOUND with the code in the message.
 *
 * Registration is explicit (no filesystem scanning), so the set of code that can
 * touch user text is readable in one place.
 */
@Injectable()
export class ModelAdapterRegistry {
  private readonly adapters = new Map<string, ModelAdapter>();

  register(adapter: ModelAdapter): void {
    this.adapters.set(adapter.provider_code, adapter);
  }

  has(providerCode: string): boolean {
    return this.adapters.has(providerCode);
  }

  get(providerCode: string): ModelAdapter {
    const adapter = this.adapters.get(providerCode);
    if (!adapter) {
      throw new ModelAdapterError('ADAPTER_NOT_FOUND', `no adapter registered for provider ${providerCode}`, {
        provider_code: providerCode,
        registered: [...this.adapters.keys()],
      });
    }
    return adapter;
  }

  /** Every registered adapter — the contract suite iterates this. */
  list(): ModelAdapter[] {
    return [...this.adapters.values()];
  }

  /** True when any registered adapter can leave the machine. Used by health. */
  hasNetworkAdapter(): boolean {
    return this.list().some((adapter) => adapter.makesNetworkCalls);
  }
}
