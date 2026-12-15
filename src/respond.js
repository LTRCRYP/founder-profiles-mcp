// Small helpers shared by every tool.

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export const text = (value) => ({ content: [{ type: 'text', text: value }] });
export const failure = (value) => ({ content: [{ type: 'text', text: value }], isError: true });

/** Wraps a tool handler so site problems come back as readable tool errors. */
export function guarded(handler) {
  return async (args) => {
    try {
      return await handler(args);
    } catch (err) {
      console.error('[founder-profiles-mcp]', err);
      return failure(err && err.message ? err.message : String(err));
    }
  };
}
