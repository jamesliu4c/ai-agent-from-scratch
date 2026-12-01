// Standalone smoke test: reads AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY from
// .env, sends one message to Claude Sonnet on Bedrock, and throws on any failure.
// Run: npm install @anthropic-ai/bedrock-sdk && node check-bedrock.js
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 24) {
  throw new Error(`Node 24 or newer is required, found ${process.version}`);
}

const envUrl = new URL(".env", import.meta.url);
const env = parseEnv(readFileSync(envUrl, "utf8"));

const awsAccessKey = env.AWS_ACCESS_KEY_ID;
const awsSecretKey = env.AWS_SECRET_ACCESS_KEY;
if (!awsAccessKey || !awsSecretKey) {
  throw new Error(
    "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set in .env",
  );
}

const client = new AnthropicBedrock({
  awsAccessKey,
  awsSecretKey,
  awsSessionToken: env.AWS_SESSION_TOKEN || undefined,
  awsRegion: env.AWS_REGION || "us-east-1",
});

const message = await client.messages.create({
  model: env.MODEL || "global.anthropic.claude-sonnet-5-5",
  max_tokens: 64,
  messages: [{ role: "user", content: "Reply with the single word: pong" }],
});

const text = message.content
  .map((b) => (b.type === "text" ? b.text : ""))
  .join("")
  .trim();
if (!text) throw new Error(`Empty response: ${JSON.stringify(message)}`);

console.log(`Claude replied: ${text}`);
