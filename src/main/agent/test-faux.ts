import {
  fauxProvider,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { piRuntime, type ModelRuntime } from "./pi";

export type FakeModel = {
  runtime: ModelRuntime;
  model: ReturnType<ModelRuntime["getModels"]>[number];
  /** Queues scripted replies, one per model call. */
  respond(steps: FauxResponseStep[]): void;
  calls(): number;
};

/** A Pi model runtime whose only model replies from a script: no key, no network, no cost. */
export async function fakeModel(
  agentDir: string,
  options: { tokensPerSecond?: number; models?: string[] } = {},
): Promise<FakeModel> {
  const runtime = await piRuntime(agentDir);
  const faux = fauxProvider({
    provider: "faux",
    models: (options.models ?? ["faux-1"]).map((id) => ({
      id,
      reasoning: true,
    })),
    tokensPerSecond: options.tokensPerSecond,
  });
  runtime.registerNativeProvider(faux.provider);
  const model = runtime.getModel("faux", faux.getModel().id);
  if (!model) throw new Error("faux model not registered");
  return {
    runtime,
    model,
    respond: (steps) => faux.appendResponses(steps),
    calls: () => faux.state.callCount,
  };
}
