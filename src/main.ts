import { initObservability, shutdownObservability } from "./observability.ts"
import { ExitPromptError } from "@inquirer/core"
import input from "@inquirer/input"

async function main() {
  initObservability()
  // Use a try-catch block to allow clean shutdown of observaility
  try {
    while (true) {
      const prompt = await input({ message: "You:"})
      console.log(`You said ${prompt}`)
    }
  } catch (error) {
    if (!(error instanceof ExitPromptError)) throw error;
    console.log("Bye")
  } finally {
    await shutdownObservability();
  }
}

await main();
