import { App } from "./app";
import { connect } from "./net";
import { preloadAssets } from "./render/preloadAssets";
import { SessionIdSchema } from "@model/protocol";
import { consoleSink, logger, parseLevel } from "@shared/logger";

const query = new URLSearchParams(location.search);

logger.configure({ level: parseLevel(query.get("log"), "warn"), sinks: [consoleSink] });

function linkedSessionId(): string | null {
  const parsed = SessionIdSchema.safeParse(query.get("s")?.toLowerCase());
  return parsed.success ? parsed.data : null;
}

async function main(): Promise<void> {
  const canvas = document.getElementById("canvas") as HTMLCanvasElement | null;
  if (!canvas) throw new Error("#canvas not found");

  preloadAssets();

  const app = new App(canvas, await connect());
  const meta = import.meta as unknown as { hot?: { dispose: (cb: () => void) => void } };
  meta.hot?.dispose(() => app.dispose());
  await app.run(linkedSessionId());
}

main().catch((err) => {
  logger.error("app", "fatal", { err });
  const pre = document.createElement("pre");
  Object.assign(pre.style, { color: "red", padding: "1em" });
  pre.textContent = String(err);
  document.body.innerHTML = "";
  document.body.appendChild(pre);
});
