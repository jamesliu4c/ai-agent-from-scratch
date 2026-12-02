import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import { ExitPromptError } from "@inquirer/core";
import input from "@inquirer/input";
import {
  initObservability,
  shutdownObservability,
  withLlmSpan,
} from "./observability.ts";

function createAnthropicClient() {
  const awsAccessKey = process.env.AWS_ACCESS_KEY_ID;
  const awsSecretKey = process.env.AWS_SECRET_ACCESS_KEY;
  return new AnthropicBedrock({ awsAccessKey, awsSecretKey });
}
const client = createAnthropicClient();

// It's good to have these be configrable by environment variable
const model = process.env.MODEL || "global.anthropic.claude-sonnet-5-5";
const max_tokens = process.env.MAX_TOKENS || 4096;
const system = "You are an expert in JavaScript and tool use. If I give you an example tool, tell me what to arguments to give to the tool";

// We're using let to make it clear that it will change
const messages = [];

async function llmCall(userRequest) {
  messages.push({ role: "user", content: userRequest });
  const request = { model, max_tokens, system, messages };
  const response = await withLlmSpan(request, () =>
    client.messages.create(request),
  );
  // Just keep the textual response, and smush everything else into ""
  const text = response.content
    .map((blob) => (blob.type === "text" ? blob.text : ""))
    .join("");
  messages.push({ role: "assistant", content: text });
  return text;
}

async function main() {
  initObservability();
  // Use a try-catch block to allow clean shutdown of observaility
  try {
    while (true) {
      const prompt = await input({ message: "You:" });
      console.log(await llmCall(prompt));
    }
  } catch (error) {
    if (!(error instanceof ExitPromptError)) throw error;
    console.log("Bye");
  } finally {
    await shutdownObservability();
  }
}

await main();
