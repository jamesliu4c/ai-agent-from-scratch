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
