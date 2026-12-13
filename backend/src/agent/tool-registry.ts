import type { z } from 'zod';
import { ToolError, type ToolDefinition, type ToolKind } from './tool-contract';

/**
 * The Tool Registry — an allow-list, not a lookup table.
 *
 * Nothing is discoverable by convention: a tool exists only because a module
 * registered it here at boot. That is what makes "the agent can only do what we
 * listed" a fact rather than a hope — there is no path from a model's output to an
 * unregistered handler.
 *
 * Versions are kept side by side so a contract can change without breaking a
 * caller that pinned the old one; `resolve` picks the newest unless asked
 * otherwise, and an unknown version is an error rather than a silent fallback
 * (falling back would let a caller believe it got the shape it asked for).
 */
export class ToolRegistry {
  private readonly tools = new Map<string, Map<number, ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>>>();

  register(definition: ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>): void {
    if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(definition.name)) {
      throw new Error(`tool name must be dotted and lowercase: ${definition.name}`);
    }
    if (!Number.isInteger(definition.version) || definition.version < 1) {
      throw new Error(`tool version must be a positive integer: ${definition.name}@${definition.version}`);
    }
    if (definition.scopes.length === 0) {
      throw new Error(`tool must declare at least one scope: ${definition.name}`);
    }
    const versions = this.tools.get(definition.name) ?? new Map();
    if (versions.has(definition.version)) {
      throw new Error(`tool already registered: ${definition.name}@${definition.version}`);
    }
    versions.set(definition.version, definition);
    this.tools.set(definition.name, versions);
  }

  /** The newest registered version, or a specific one when asked. */
  resolve(name: string, version?: number): ToolDefinition<z.ZodTypeAny, z.ZodTypeAny> {
    const versions = this.tools.get(name);
    if (!versions) throw new ToolError('UNKNOWN_TOOL', `Unknown tool: ${name}`, { tool: name });
    if (version === undefined) {
      const newest = Math.max(...versions.keys());
      return versions.get(newest)!;
    }
    const exact = versions.get(version);
    if (!exact) {
      throw new ToolError('TOOL_VERSION_MISMATCH', `Unknown version ${version} of ${name}`, {
        tool: name,
        requested: version,
        available: [...versions.keys()].sort((a, b) => a - b),
      });
    }
    return exact;
  }

  /**
   * What a caller may see. `kind` filters by phase (A1 asks for `read` only), and
   * `scopes` hides tools the caller could not invoke anyway — advertising a tool
   * that will be refused is how a model learns to retry forever.
   */
  list(options: { kind?: ToolKind; scopes?: string[] } = {}): Array<Omit<ToolDefinition, 'handler' | 'input' | 'output'> & { input_schema: unknown }> {
    const out: Array<Omit<ToolDefinition, 'handler' | 'input' | 'output'> & { input_schema: unknown }> = [];
    for (const versions of this.tools.values()) {
      const newest = versions.get(Math.max(...versions.keys()))!;
      if (options.kind && newest.kind !== options.kind) continue;
      if (options.scopes && !newest.scopes.every((scope) => options.scopes!.includes(scope))) continue;
      out.push({
        name: newest.name,
        version: newest.version,
        kind: newest.kind,
        description: newest.description,
        scopes: newest.scopes,
        input_schema: newest.input,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  get size(): number {
    return this.tools.size;
  }
}
