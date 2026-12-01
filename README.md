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
import { initObservability, shutdownObservability } from "./observability.ts"

async function main() {
  initObservability()
  // Use a try-catch block to allow clean shutdown of observaility
  try {
    console.log("Hello World!")
  } finally {
    await shutdownObservability();
  }
}

await main();
```

Then add the ability to get input from the user. For a nicer experience, we use the Inquierer
library, to ask for a prompt the user

```TypeScript
const prompt = await input({message: "You:"});
console.log(`You said ${prompt}`)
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
