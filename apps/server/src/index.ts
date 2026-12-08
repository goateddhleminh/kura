import { buildApp } from "./app.js";
import { disconnectPrisma } from "./db.js";

async function main() {
  const { app, config } = await buildApp();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down VaultKey server");
    await app.close();
    await disconnectPrisma();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({
    port: config.port,
    host: config.host,
  });
}

main().catch((err) => {
  console.error("Failed to start VaultKey server:", err);
  process.exit(1);
});
