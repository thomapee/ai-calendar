import type {
  ApprovalKind,
  ApprovalOutcome,
  ApprovalRequest,
} from "./approval-request";

type Ask = (
  req: ApprovalRequest,
  signal?: AbortSignal,
) => Promise<ApprovalOutcome>;

/**
 * Answers approval dialogs for the packaged agent spec (ruling R12). Created only with the
 * desktop test hooks (`testHooksEnabled`), so it is dead in what ships.
 */
export type ApprovalTestHook = {
  /** Answers for the next requests, oldest first; with none queued the real dialog shows. */
  answers: ApprovalOutcome[];
  /** Every request the host asked about, in order. */
  seen: Array<{ kind: ApprovalKind; toolName: string; protected: boolean }>;
  /** The running approval host's token, for the spec's secret scan. */
  hostToken: string | null;
};

export function createApprovalTestHook(): ApprovalTestHook {
  return { answers: [], seen: [], hostToken: null };
}

/** `ask`, answered from the hook's queue when an answer is queued; recorded either way. */
export function withTestAnswers(ask: Ask, hook: ApprovalTestHook): Ask {
  return (req, signal) => {
    hook.seen.push({
      kind: req.kind,
      toolName: req.toolName,
      protected: req.protected,
    });
    const answer = hook.answers.shift();
    return answer === undefined ? ask(req, signal) : Promise.resolve(answer);
  };
}
