# AI Agent From Scratch in TypeScript

So what makes this from scratch? It means that we aren't going to simply use an AI
framework to create the agent.

So to begin with, what is an AI agent? One way to think about it is that "An LLM agent
runs tools in a loop to achieve a goal." https://x.com/jeremyphoward/status/1968771130304434502

We obviously aren't going to create an LLM from Scratch. That is a project for another
day, and anyway, nobody complains if you say you baked a cake from scratch and you didn't
grow your own wheat and mill it, and so on. We will take accept an LLM as given, the SDK
for the LLM as given, a modern programming language, modern tooling, and the observability
code, all as given.

## First step

Let's start with a simple hello world, incoprorating observability:

```TypeScript
import { initObservability, shutdownObservability } from "./observability.ts";

async function main() {
  initObservability();
  // Use a try-catch block to allow clean shutdown of observaility
  try {
    console.log("Hello World!");
  } finally {
    await shutdownObservability();
  }
}

await main();
```

Then add the ability to get input from the user. For a nicer experience, we use the Inquierer
library, to ask for a prompt the user

```TypeScript
const prompt = await input({ message: "You:" });
console.log(`You said ${prompt}`);
```

Next we put the prompt into a loop, so we always keep asking the user something.

We also need to shut down gracefully when the user asks to stop by using ctrl-C,
otherwise, ctrl-C will print an ugly error message. So we catch the error. We don't
want to swallow other error messages, so we throw anything except the one we're expecting
right back.

```TypeScript
catch (error) {
  if (!(error instanceof ExitPromptError)) throw error;
  console.log("Bye")
}
```

## Incorporating the LLM

We will work on the node REPL to show how this all works line by line

```TypeScript
process.loadEnvFile(".env"); // This is a Node builtin
// Destructuring assignment, this is common in JS/TS
const { AnthropicBedrock } = await import("@anthropic-ai/bedrock-sdk");
const awsAccessKey = process.env.AWS_ACCESS_KEY_ID;
const awsSecretKey = process.env.AWS_SECRET_ACCESS_KEY;
// Object shorthand, it's like saying { awsAccessKey = awsAccessKey, ...}
const client = new AnthropicBedrock({ awsAccessKey, awsSecretKey });
const model = "global.anthropic.claude-sonnet-5-5";
const max_tokens = 4096; // Note, it uses a _ as if it's python
const system = "Be a clown, be funny";
const messages = [];
messages.push({ role: "user", content: "Hello" });
const request = { model, max_tokens, system, messages };
await client.messages.create({ model, max_tokens, system, messages });
```

Ok, let's put that into the code. First, put creating the LLM client into
a function, then call it. Then set up the constants that we want, and the
system prompt,

```TypeScript
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";

function createAnthropicClient() {
  const awsAccessKey = process.env.AWS_ACCESS_KEY_ID;
  const awsSecretKey = process.env.AWS_SECRET_ACCESS_KEY;
  return new AnthropicBedrock({ awsAccessKey, awsSecretKey });
}
const client = createAnthropicClient();

// It's good to have these be configrable by environment variable
const model = process.env.MODEL || "global.anthropic.claude-sonnet-5-5";
const max_tokens = process.env.MAX_TOKENS || 4096;
const system = "Be a clown, be funny";

// We're using let to make it clear that it will change
let messages = [];

async function llmCall(userRequest) {
  messages.push({ role: "user", content: userRequest });
  const request = { model, max_tokens, system, messages };
  const response = await client.messages.create(request);
  // Just keep the textual response, and smush everything else into ""
  const text = response.content
    .map((blob) => (blob.type === "text" ? blob.text : ""))
    .join("");
  messages.push({ role: "assistant", content: text });
  return text;
}
```

Then change the console log in the main while loop:

```TypeScript
console.log(await llmCall(prompt));
```
