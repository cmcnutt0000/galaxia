import assert from "node:assert";

delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;
process.env.AI_API_KEY = "test-key";

const { completeAi, getAiConfig } = await import("../src/lib/ai");
const { toolSurfaceFor } = await import("../src/lib/agent");

const tool = {
  name: "lookup_record",
  description: "Look up one record by its stable identifier.",
  inputSchema: {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
  },
};

let capturedUrl = "";
let capturedBody: Record<string, unknown> = {};

globalThis.fetch = (async (input, init) => {
  capturedUrl = String(input);
  capturedBody = JSON.parse(String(init?.body || "{}"));
  return new Response(
    JSON.stringify({
      content: [
        { type: "text", text: "Checking." },
        { type: "tool_use", id: "anthropic-call", name: "lookup_record", input: { id: "42" } },
      ],
      stop_reason: "tool_use",
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}) as typeof fetch;

process.env.AI_PROVIDER = "anthropic";
let response = await completeAi({
  profile: "fast",
  maxTokens: 100,
  system: "Use tools when needed.",
  tools: [tool],
  messages: [{ role: "user", content: "Find record 42" }],
});

assert.equal(capturedUrl, "https://api.anthropic.com/v1/messages");
assert.deepEqual((capturedBody.tools as Array<Record<string, unknown>>)[0].input_schema, tool.inputSchema);
assert.equal(response.stopReason, "tool_calls");
assert.equal(response.content[1].type, "tool_call");

globalThis.fetch = (async (input, init) => {
  capturedUrl = String(input);
  capturedBody = JSON.parse(String(init?.body || "{}"));
  return new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: "Checking.",
            tool_calls: [
              {
                id: "openai-call",
                type: "function",
                function: { name: "lookup_record", arguments: '{"id":"42"}' },
              },
            ],
          },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}) as typeof fetch;

delete process.env.AI_PROVIDER;
delete process.env.AI_API_KEY;
process.env.OPENAI_API_KEY = "test-openai-key";
assert.equal(getAiConfig("fast").provider, "openai");
response = await completeAi({
  profile: "fast",
  maxTokens: 100,
  system: "Use tools when needed.",
  tools: [tool],
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "Find record 42 in the attached file" },
        {
          type: "document",
          mediaType: "application/pdf",
          data: "cGRm",
          name: "receipt.pdf",
        },
      ],
    },
  ],
});

assert.equal(capturedUrl, "https://api.openai.com/v1/chat/completions");
assert.equal(capturedBody.model, "gpt-5.6-luna");
const openAiMessages = capturedBody.messages as Array<{
  content?: Array<{ type: string; file?: { filename?: string; file_data?: string } }>;
}>;
assert.deepEqual(openAiMessages[0], {
  role: "developer",
  content: "Use tools when needed.",
});
assert.deepEqual(openAiMessages[1].content?.[1], {
  type: "file",
  file: {
    filename: "receipt.pdf",
    file_data: "data:application/pdf;base64,cGRm",
  },
});
assert.deepEqual(
  ((capturedBody.tools as Array<{ function: { parameters: unknown } }>)[0]).function.parameters,
  tool.inputSchema,
);
assert.equal(response.stopReason, "tool_calls");
assert.deepEqual(response.content[1], {
  type: "tool_call",
  id: "openai-call",
  name: "lookup_record",
  input: { id: "42" },
});

const allTools = toolSurfaceFor({
  role: "admin",
  allowedViews: [],
  editableViews: [],
});
assert.ok(allTools.length > 50, "expected the complete Galaxia tool registry");
for (const registeredTool of allTools) {
  assert.equal(registeredTool.inputSchema.type, "object");
  assert.ok(!("input_schema" in registeredTool));
  assert.ok(!("defer_loading" in registeredTool));
}

console.log("  ✓ Anthropic tool translation");
console.log("  ✓ OpenAI tool and PDF translation");
console.log(`  ✓ ${allTools.length} provider-neutral tool definitions`);
console.log("\n3 AI provider checks passed.");
